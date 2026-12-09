const hasRealKey = (val) =>
  Boolean(val && !val.startsWith('your_'));

export const getAiConfigStatus = () => {
  const preferred = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
  const geminiReady = hasRealKey(process.env.GEMINI_API_KEY);
  const openaiReady = hasRealKey(process.env.OPENAI_API_KEY);

  return {
    preferredProvider: preferred,
    geminiConfigured: geminiReady,
    openaiConfigured: openaiReady,
    anyConfigured: geminiReady || openaiReady,
  };
};

const callGemini = async (prompt) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!hasRealKey(apiKey)) {
    const err = new Error('GEMINI_API_KEY is not configured in backend/.env.');
    err.statusCode = 503;
    throw err;
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 350,
      },
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    const msg = data?.error?.message || `Gemini API returned status ${response.status}`;
    const err = new Error(msg);
    err.statusCode = response.status >= 400 && response.status < 500 ? 502 : 503;
    throw err;
  }

  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || '')
    .join('')
    .trim();

  if (!text) {
    const err = new Error('Gemini returned an empty response.');
    err.statusCode = 502;
    throw err;
  }

  return { text, provider: 'gemini', model };
};

const callOpenAI = async (prompt) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!hasRealKey(apiKey)) {
    const err = new Error('OPENAI_API_KEY is not configured in backend/.env.');
    err.statusCode = 503;
    throw err;
  }

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are an enterprise task assistant inside PulseWorks AI. Give concise, accurate, plain-text answers.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.3,
      max_tokens: 350,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    const msg = data?.error?.message || `OpenAI API returned status ${response.status}`;
    const err = new Error(msg);
    err.statusCode = response.status >= 400 && response.status < 500 ? 502 : 503;
    throw err;
  }

  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    const err = new Error('OpenAI returned an empty response.');
    err.statusCode = 502;
    throw err;
  }

  return { text, provider: 'openai', model };
};

const runAiCompletion = async (prompt) => {
  const status = getAiConfigStatus();
  if (!status.anyConfigured) {
    const err = new Error(
      'AI provider is not configured. Add GEMINI_API_KEY or OPENAI_API_KEY to backend/.env.'
    );
    err.statusCode = 503;
    throw err;
  }

  const primary = status.preferredProvider === 'openai' ? 'openai' : 'gemini';
  const secondary = primary === 'gemini' ? 'openai' : 'gemini';

  const invoke = (provider) =>
    provider === 'openai' ? callOpenAI(prompt) : callGemini(prompt);

  const isConfigured = (provider) =>
    provider === 'openai' ? status.openaiConfigured : status.geminiConfigured;

  if (isConfigured(primary)) {
    try {
      return await invoke(primary);
    } catch (primaryError) {
      if (isConfigured(secondary)) {
        return await invoke(secondary);
      }
      throw primaryError;
    }
  }

  return await invoke(secondary);
};

export const generateTaskSummary = async ({ title, description, priority, status }) => {
  const prompt = [
    'Summarize the following enterprise workspace task in 2-3 clear, actionable sentences.',
    `Task Title: ${title || 'Untitled Task'}`,
    `Priority: ${priority || 'Medium'} | Status: ${status || 'Pending'}`,
    `Description:\n${description}`,
  ].join('\n\n');

  return runAiCompletion(prompt);
};

export const answerTaskDocumentQuestion = async ({ task, question }) => {
  const attachments = task.attachments || [];
  const pdfDocs = attachments.filter((att) => att.extractedText && att.extractedText.trim().length > 0);
  const imageDocs = attachments.filter((att) => att.mimeType?.startsWith('image/'));

  const contextSections = [
    `Task Title: ${task.title}`,
    `Task Description: ${task.description || 'No description provided.'}`,
  ];

  const sources = [];

  pdfDocs.forEach((doc) => {
    const excerpt = doc.extractedText.slice(0, 6000);
    contextSections.push(`Document "${doc.filename}" (${doc.pageCount || '?'} pages):\n${excerpt}`);
    sources.push(`${doc.filename}${doc.pageCount ? ` (${doc.pageCount}p)` : ''}`);
  });

  if (pdfDocs.length === 0 && imageDocs.length > 0) {
    contextSections.push(
      `Image attachments present (OCR not extracted from images): ${imageDocs
        .map((d) => d.filename)
        .join(', ')}`
    );
  }

  const limitationNote =
    pdfDocs.length === 0
      ? imageDocs.length > 0
        ? 'Note: Only image attachments are uploaded (text extraction applies to PDF documents); answer is based on the task title and description.'
        : 'Note: No PDF documents are attached to this task; answer is based on the task title and description.'
      : null;

  const prompt = [
    'Answer the user question strictly using the provided task context and attached document text.',
    'If the context does not contain the answer, say so honestly instead of guessing.',
    contextSections.join('\n\n---\n\n'),
    `User Question: ${question}`,
  ].join('\n\n');

  const result = await runAiCompletion(prompt);

  return {
    answer: result.text,
    provider: result.provider,
    model: result.model,
    sources,
    limitationNote,
  };
};

