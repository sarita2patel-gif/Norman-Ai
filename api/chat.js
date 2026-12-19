module.exports = async function handler(req, res) {
  
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Server is missing GEMINI_API_KEY environment variable.' });
  }

  try {
    const { prompt, systemInstruction } = req.body || {};
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'Prompt is required.' });
    }

    // Keep public prompts bounded to protect your quota
    const cleanPrompt = prompt.trim().slice(0, 2000);
    const cleanSystem =
      typeof systemInstruction === 'string' && systemInstruction.trim()
        ? systemInstruction.trim().slice(0, 1500)
        : 'You are J.A.R.V.I.S., a concise, intelligent, British-style holographic AI assistant.';

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: cleanSystem }] },
        contents: [{ role: 'user', parts: [{ text: cleanPrompt }] }]
      })
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      return res.status(upstream.status).json({ error: 'Gemini upstream error', detail: errText.slice(0, 300) });
    }

    const data = await upstream.json();
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: 'Internal proxy error' });
  }
}
