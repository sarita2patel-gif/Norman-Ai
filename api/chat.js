let cachedTtsModel = null;

module.exports = async function handler(req, res) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
  if (!apiKey) {
    return res.status(500).json({ error: 'Missing GEMINI_API_KEY in Vercel Environment Variables.' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const isTest = req.method === 'GET';
  const mode = body.mode || 'chat';
  const prompt = isTest ? 'Say "Norman online" in 3 words.' : String(body.prompt || '').trim().slice(0, 2000);
  const systemInstruction =
    typeof body.systemInstruction === 'string' && body.systemInstruction.trim()
      ? body.systemInstruction.trim().slice(0, 1500)
      : 'You are Norman, a cool, smart, friendly AI assistant.';

  if (!prompt && !body.image) {
    return res.status(400).json({ error: 'Prompt or image is required.' });
  }

  // 1. STUDIO AI VOICE (GEMINI NEURAL TTS) MODE
  if (mode === 'tts') {
    const speakText = prompt.slice(0, 500);
    const voiceName = String(body.voiceName || 'Puck').trim();
    const styleNote = String(body.style || 'Speak naturally in a cool, warm, friendly tone.').trim();
    const allModels = ['gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview', 'gemini-3.8-flash-lite-tts'];
    const ttsModels = cachedTtsModel ? [cachedTtsModel, ...allModels.filter(m => m !== cachedTtsModel)] : allModels;

    for (const model of ttsModels) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const ttsUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const upstream = await fetch(ttsUrl, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${styleNote}\n\n${speakText}` }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName }
                }
              }
            }
          })
        });
        clearTimeout(timeout);

        if (upstream.ok) {
          const data = await upstream.json();
          const resParts = data?.candidates?.[0]?.content?.parts || [];
          const audioPart = resParts.find(p => p.inlineData || p.inline_data);
          const inline = audioPart?.inlineData || audioPart?.inline_data;
          if (inline && inline.data) {
            cachedTtsModel = model;
            return res.status(200).json({
              ok: true,
              audioBase64: inline.data,
              mimeType: inline.mimeType || inline.mime_type || 'audio/L16;rate=24000',
              model
            });
          }
        }
      } catch (_) { clearTimeout(timeout); }
    }

    return res.status(503).json({ error: 'Gemini TTS unavailable; use browser voice fallback.' });
  }

  // 2. IMAGE GENERATION MODE
  if (mode === 'image') {
    const imgPrompt = prompt || 'futuristic golden glowing holographic orb';
    try {
      const parts = [{ text: imgPrompt }];
      if (body.image && body.image.data) {
        parts.push({
          inline_data: {
            mime_type: body.image.mimeType || 'image/jpeg',
            data: body.image.data
          }
        });
      }

      const imgEndpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent';
      const upstream = await fetch(imgEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
        })
      });

      if (upstream.ok) {
        const data = await upstream.json();
        const resParts = data?.candidates?.[0]?.content?.parts || [];
        const imgPart = resParts.find(p => p.inlineData || p.inline_data);
        const inline = imgPart?.inlineData || imgPart?.inline_data;
        if (inline && inline.data) {
          const mime = inline.mimeType || inline.mime_type || 'image/png';
          return res.status(200).json({
            ok: true,
            imageUrl: `data:${mime};base64,${inline.data}`,
            reply: `Generated with Gemini: **"${imgPrompt}"**`
          });
        }
      }
    } catch (_) {}

    const seed = Math.floor(Math.random() * 1000000);
    const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(imgPrompt)}?width=768&height=768&seed=${seed}&nologo=true`;
    return res.status(200).json({
      ok: true,
      imageUrl: fallbackUrl,
      reply: `Generated image for **"${imgPrompt}"**!`
    });
  }

  // 3. TEXT + VISION (IMAGE UPLOAD) MODE
  try {
    const parts = [{ text: prompt || 'Analyze this image clearly.' }];
    if (body.image && body.image.data) {
      parts.push({
        inline_data: {
          mime_type: body.image.mimeType || 'image/jpeg',
          data: body.image.data
        }
      });
    }

    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }]
      })
    });

    const data = await upstream.json();
    if (!upstream.ok) {
      return res.status(upstream.status).json({
        error: 'Gemini API rejected the request',
        status: upstream.status,
        detail: data?.error?.message || data
      });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    return res.status(200).json({ ok: true, reply });
  } catch (err) {
    return res.status(500).json({ error: 'Proxy error', detail: String(err.message || err) });
  }
};
