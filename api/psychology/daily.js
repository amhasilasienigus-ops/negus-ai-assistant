'use strict';

const { requireNegusAuth } = require('../_lib/negus-auth');

const ALLOWED_ORIGINS = new Set([
  'https://amhasilasienigus-ops.github.io',
  'https://negus-ai-assistant.vercel.app',
  'https://negus-ai-assistant-git-feature-single-pin-session-auth-negusai.vercel.app'
]);

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];

function setCors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

function getText(data) {
  return (data?.candidates || [])
    .flatMap(candidate => candidate?.content?.parts || [])
    .map(part => part?.text || '')
    .join('\n')
    .trim();
}

function parseLesson(raw) {
  const cleaned = String(raw || '').replace(/^\uFEFF/, '').trim()
    .replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
  const lesson = JSON.parse(cleaned);
  const required = [
    'title', 'quote', 'quoteSource', 'principle', 'bookSource',
    'sections', 'action', 'selfReview', 'exercise', 'spiritual',
    'lifeExample', 'bookLesson'
  ];
  for (const key of required) {
    if (!(key in lesson)) throw new Error('Missing field: ' + key);
  }
  for (const key of required.filter(k => k !== 'sections')) {
    if (typeof lesson[key] !== 'string' || lesson[key].trim().length < 8) {
      throw new Error('Invalid field: ' + key);
    }
  }
  if (!Array.isArray(lesson.sections) || lesson.sections.length !== 12) {
    throw new Error('The generated lesson must contain exactly 12 complete sections.');
  }
  lesson.sections = lesson.sections.map((section, index) => {
    if (!section || typeof section.heading !== 'string' || typeof section.content !== 'string' ||
        section.heading.trim().length < 3 || section.content.trim().length < 150) {
      throw new Error('Invalid lesson section ' + (index + 1));
    }
    return { heading: section.heading.trim(), content: section.content.trim() };
  });
  const totalSectionChars = lesson.sections.reduce((sum, section) => sum + section.content.length, 0);
  if (totalSectionChars < 2400) throw new Error('The generated lesson is too short.');
  return lesson;
}


function buildDailyFallbackLesson(day, previousTopics = []) {
  const topics = [
    ['FOMOን በማስረጃ መቆጣጠር','የገበያ እድል ሁሉ የእኔ እድል አይደለም፤ ያመለጠ ትሬድ ኪሳራ አይደለም።'],
    ['ከኪሳራ በኋላ የበቀል ትሬድን ማቆም','ኪሳራን በችኮላ ለመመለስ መሞከር አደጋን ያበዛል፤ የቀኑን ህግ ማክበር የተሻለ ውሳኔ ነው።'],
    ['የማረጋገጫ ትዕግስትን ማዳበር','የመጀመሪያ የዋጋ እንቅስቃሴ ማስረጃ ሳይሆን ጥያቄ ነው፤ የተዘጋ ሻማና መዋቅር እስኪያረጋግጡ መጠበቅ ያስፈልጋል።'],
    ['ኪሳራን በሙያዊነት መቀበል','ትክክለኛ የእቅድ ትሬድም በStop Loss ሊያበቃ ይችላል፤ የአንድ ውጤት ብቻ የውሳኔ ጥራትን አይወስንም።'],
    ['ከትርፍ በኋላ ራስን መግዛት','አንድ ትርፋማ ትሬድ ተጨማሪ አደጋ ለመውሰድ ፈቃድ አይደለም፤ ትርፍንም በዲሲፕሊን መጠበቅ ይገባል።'],
    ['Overtradingን መከላከል','ብዙ ጊዜ ቻርት ላይ መቆየት ብዙ ጥሩ ውሳኔ አያመጣም፤ የትሬድ ብዛት ገደብ ካፒታልን ይጠብቃል።'],
    ['የዳታ ጥራትን ማረጋገጥ','የማይታወቅ ዋጋ፣ የጎደለ ጊዜ ክፈፍ ወይም ያልተረጋገጠ ዜና ሲኖር DATA QUALITY ERROR — WAIT ማለት ነው።'],
    ['የትሬድ ዕቅድን በጽሑፍ መከተል','Entry፣ Stop Loss፣ Target፣ invalidation እና የወጪ ግምት ከመግባት በፊት መጻፍ ስሜትን ከውሳኔ ይለያል።'],
    ['የገበያ ጫጫታን ከሲግናል መለየት','እያንዳንዱ የዋጋ መወዛወዝ መዋቅር አይደለም፤ የተረጋገጠ የጊዜ ክፈፍ እና የዋጋ መዝጊያ ያስፈልጋል።'],
    ['የመግቢያ ፍርሃትን መቆጣጠር','ፍርሃት ሲነሳ ዕቅድን መቀየር አይገባም፤ የተጻፈው ህግ እና የማስረጃ ሁኔታ ብቻ ውሳኔን ይመሩ።'],
    ['የትሬድ በኋላ ግምገማን ማሻሻል','ጆርናል የትርፍ ቁጥር ብቻ አይደለም፤ የውሳኔ ሂደት፣ ስሜት፣ ማስረጃና የህግ መከተል መመዝገብ አለበት።'],
    ['የተሟላ setup እስኪመጣ መጠበቅ','የማይገባ ትሬድን መተው የተሳሳተ እርምጃ አይደለም፤ የእቅድ ጥራትን የሚጠብቅ ሙያዊ ውሳኔ ነው።']
  ];
  const index = Math.abs(Number(String(day).replace(/-/g,'')) || 1) % topics.length;
  let topic = topics[index];
  for (let n = 0; n < topics.length; n++) {
    const candidate = topics[(index + n) % topics.length];
    if (!previousTopics.some(item => String(item).includes(candidate[0]))) { topic = candidate; break; }
  }
  const title = topic[0], principle = topic[1];
  const core = ' ይህ መርህ ስሜትን ማጥፋት ሳይሆን ስሜት ቢነሳም ውሳኔን በተጻፈ ህግና በሚታይ ማስረጃ ላይ ማቆየት ነው። የባለሙያ ትሬደር የሚቆጣጠረው የገበያውን ቀጣይ እንቅስቃሴ ሳይሆን የራሱን ዝግጅት፣ የአደጋ መጠንና የመግቢያ ውሳኔ ነው። የተሻለ ውሳኔ ማለት ሁልጊዜ ትርፍ ማለት አይደለም፤ በትክክለኛ ሂደት መሥራት ማለት ነው።';
  const blocks = [
    ['የዛሬው የአእምሮ ችሎታ', 'የዛሬው ርዕስ ' + title + ' ነው። ' + principle + core + ' ዛሬ የምትለማመደው ችሎታ ውጤትን በግድ ማስገኘት ሳይሆን ትክክለኛ ሂደትን በተደጋጋሚ መከተል ነው።'],
    ['ይህ ችሎታ ለምን ያስፈልጋል?', 'EUR/USD በዜና፣ በየጊዜ ክፈፉ የተለያየ ፍጥነትና በገበያ ፈሳሽነት ምክንያት ፈጣን ለውጥ ያሳያል። ትሬደር የሚያየውን እያንዳንዱን እንቅስቃሴ እድል እንደሆነ ከቆጠረ የማይገባ ቦታ ላይ ይገባል። የስነ-ልቦና ዲሲፕሊን በማስረጃ የተደገፈውን setup ከጫጫታ መለየት፣ የቀኑን የአደጋ ገደብ ማክበርና ከአንድ ውጤት በኋላ ስሜት እንዳይመራህ ይረዳል።' + core],
    ['በሰውነትና በሐሳብ የሚታዩ ምልክቶች', 'ስሜታዊ ግፊት ሲጨምር ልብ መፍጠን፣ ትንፋሽ መቀየር፣ ቻርቱን ደጋግሞ ማየት ወይም “አሁን ካልገባሁ እድሉ ያመልጣል” የሚል ሐሳብ ሊነሳ ይችላል። እነዚህ የመግቢያ ምልክቶች አይደሉም፤ ለአንድ ደቂቃ ራስን ማቆም የሚያስፈልግበት ማስጠንቀቂያ ናቸው። ስሜቱን በስም ጥራው፣ በቀስታ ተንፍስ፣ ከዚያ ወደ checklist ተመለስ።' + core],
    ['የEUR/USD ተግባራዊ ምሳሌ', 'ዋጋው በM5 ላይ በፍጥነት ከፍ ብሎ የቀድሞ swing high እንደሰበረ አስብ። ይህ ብቻ BUY ለመግባት በቂ ምክንያት አይደለም። መጀመሪያ D1/H4 አውድን፣ H1 መዋቅርን፣ M15 setupን እና M5 የተዘጋ ሻማ ማረጋገጫን አረጋግጥ። የዜና ሰዓት ቅርብ ከሆነ spread መስፋትንና slippage ገምግም። ዋጋው ከሄደ ተወው፤ የተሟላ retest ካልተፈጠረ አትከታተል።' + core],
    ['የተለመዱ ስህተቶችና ውጤታቸው', 'የመጀመሪያው ስህተት የተንቀሳቀሰውን ሻማ በመከተል ያለ ዕቅድ መግባት ነው። ሁለተኛው Stop Lossን በፍርሃት ማራቅ ነው። ሶስተኛው ኪሳራን ለመመለስ lot sizeን ማሳደግ ነው። አራተኛው ከትርፍ በኋላ ራስን ከመጠን በላይ መተማመን ነው። እነዚህ የአንድ ትሬድ አደጋን ያሳድጋሉ። ስህተት ካየህ በጆርናል ጻፍ፤ ሂደቱን አስተካክል።' + core],
    ['የውሳኔ ማጣሪያ ሶስት ደረጃዎች', 'ደረጃ አንድ፦ ዳታ፤ ዋጋው፣ የጊዜ ክፈፉና የዜና መረጃው ትክክለኛ ናቸው? ደረጃ ሁለት፦ እቅድ፤ Entry፣ structural Stop Loss፣ target፣ invalidation፣ spreadና ወጪ ተገልጸዋል? ደረጃ ሶስት፦ ስሜት፤ እየገባህ ያለኸው በህግ ምክንያት ነው ወይስ በፍርሃትና በችኮላ? ከሶስቱ አንዱ ካልተሟላ WAIT በል።' + core],
    ['በNEGUS የጊዜ ክፈፍ ሥርዓት መተግበር', 'D1/H4 የትልቁን አውድና ዋና የድጋፍ/መቋቋም ቦታዎች ያሳያሉ። H1 የውስጥ መዋቅርን ይገልጣል፤ M15 የsetup ቦታን ይለያል፤ M5 የመግቢያ ማረጋገጫ ብቻ ነው። BOS/CHoCH፣ liquidity sweep፣ FVG ወይም OB እንደ ሊመረመሩ የሚገቡ አካባቢዎች እንጂ እርግጠኛ የገበያ ትዕዛዝ አይደሉም። ጊዜ ክፈፎች ሲቃረኑ ጠብቅ።' + core],
    ['ትሬድ ክፍት ሳለ ስሜትን ማስተዳደር', 'ከገባህ በኋላ የዋጋ እያንዳንዱን tick በመከታተል ውሳኔ አትቀይር። በመግቢያ ጊዜ የተጻፈውን invalidation ህግ ተከተል። የዋጋ ግርግር ብቻውን የመዋቅር ለውጥ አይደለም። Stop Lossን ማራቅ፣ የትርፍ ዒላማን በስግብግብነት መቀየር ወይም በፍርሃት መዝጋትን አስወግድ።' + core],
    ['ከኪሳራና ከትርፍ በኋላ የሚደረግ ግምገማ', 'ኪሳራ ከተፈጠረ መጀመሪያ እረፍት ውሰድ፤ የተከተልከው ህግ ትክክል ነበር? ከትርፍ በኋላም ተመሳሳይ ግምገማ አድርግ፤ ትርፍ ስለተገኘ ህግ መጣስን አትሸልም። የቀኑ የኪሳራ ገደብ ወይም የትሬድ ብዛት ገደብ ከደረሰ NO TRADE ለቀሪው ቀን ነው።' + core],
    ['ካፒታል፣ ወጪና የአደጋ መጠን', 'ከUSD 50 በታች ሂሳብ ላይ የNEGUS ዕቅድ የቀን ከፍተኛ ኪሳራ USD 0.85 እና በቀን ከፍተኛ 2 ትሬዶች ነው፤ ይህ ገደብ ከደረሰ ቀኑን አቁም። 0.01 lot ዝቅተኛ መጠን ከሆነ የstructural SL ኪሳራ ከገደቡ በላይ ከሆነ አትግባ። Spread፣ commission፣ slippage፣ swapና margin አስቀድመህ አስላ። net R:R ቢያንስ 1:2 ካልሆነ WAIT በል።' + core],
    ['ከዕለት ተዕለት ሕይወት የሚወሰድ ምሳሌ', 'አንድ ሰው ወደ ሩቅ ጉዞ ሲወጣ መንገዱን፣ የአየር ሁኔታን፣ ጊዜውንና የሚያስፈልገውን እቃ ቀድሞ ያዘጋጃል። መንገድ ላይ መዘግየት ቢኖር በቁጣ አይነዳም፤ በደህንነት እቅዱን ያስተካክላል ወይም ይቆማል። ትሬዲንግም እንዲሁ ነው፤ ገበያው እቅድህን ካልደገፈ ተወው። ካፒታልን ጠብቆ መቆየት ከያልተዘጋጀ ትሬድ ይበልጣል።' + core],
    ['የዛሬ ልምምድና ራስ-ግምገማ', 'ልምምድ፦ ከቻርት በፊት ስሜትህን ከ1–10 መዝን፤ D1/H4 አውድን ጻፍ፤ H1/M15 setup እና M5 የተዘጋ ማረጋገጫ ካልኖረ WAIT በል፤ SL፣ spread፣ net R:Rና የቀን ገደብ አረጋግጥ። በመጨረሻ ራስህን ጠይቅ፦ ማስረጃን ነው የተከተልኩት ወይስ ስሜትን? ምን አሻሽላለሁ?' + core]
  ];
  const sections = blocks.map((item, index) => ({ heading: (index + 1) + '. ' + item[0], content: item[1] }));
  return {
    title,
    quote:'የተሟላ ማስረጃን መጠበቅ ከችኮላ የበለጠ ጥንካሬ ነው።',
    quoteSource:'የዛሬ ሥልጠና ማረጋገጫ',
    principle,
    bookSource:'Mark Douglas · Trading in the Zone — የሐሳብ ማጠቃለያ',
    sections,
    action:'ዛሬ ከመግባትህ በፊት የዳታ፣ የእቅድና የስሜት ሶስቱን ማጣሪያዎች በጽሑፍ አረጋግጥ። አንዱ ካልተሟላ WAIT በል።',
    selfReview:'ዛሬ የወሰንኩት ውሳኔ በተረጋገጠ ማስረጃና በተጻፈ እቅድ ላይ ነው ወይስ በፍርሃት፣ በስግብግብነት ወይም በችኮላ?',
    exercise:'ስሜትህን ከ1–10 ጻፍ፤ D1/H4 አውድን፣ H1/M15 setupን፣ M5 የተዘጋ ማረጋገጫን አረጋግጥ፤ SL፣ spreadና net R:R አስላ፤ ካልተሟላ WAIT በል።',
    spiritual:'በጸሎትና በትሕትና ራስህን አረጋጋ። ስግብግብነትንና ችኮላን ተጠንቀቅ፤ በሐቀኝነት መሥራት፣ የራስን ድንበር ማወቅና የሌላውን መብት ማክበር የመንፈሳዊ ዲሲፕሊን ክፍል ናቸው።',
    lifeExample:'በጉዞ ላይ ያልታሰበ መዘግየት ሲኖር በቁጣ ከመንዳት ይልቅ በደህንነት እቅድን ማስተካከል እንደሚያስፈልግ፣ በገበያም የተሟላ setup ካልተገኘ መጠበቅ ይገባል።',
    bookLesson:'Trading in the Zone የሚያቀርበው ዋና ሐሳብ የአንድ ትሬድ ውጤትን ከውሳኔ ሂደት መለየት ነው። ይህ የመጽሐፉ ሐሳብ ማጠቃለያ ነው፣ ቀጥተኛ ጥቅስ አይደለም።'
  };
}

async function generate(apiKey, prompt) {
  let lastError = null;
  for (const model of MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.9,
              topP: 0.95,
              maxOutputTokens: 8192,
              responseMimeType: 'application/json'
            }
          })
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
          const text = getText(data);
          if (!text) throw new Error('Gemini returned an empty lesson.');
          return { lesson: parseLesson(text), model };
        }
        lastError = { status: response.status, message: data?.error?.message || 'Gemini request failed.', model };
        if (![429, 500, 502, 503, 504].includes(response.status)) break;
      } catch (error) {
        lastError = { status: 0, message: error?.message || 'Generation failed.', model };
      }
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1200 * Math.pow(2, attempt - 1)));
    }
  }
  console.error('NEGUS daily psychology provider attempts exhausted:', lastError);
  const error = new Error(lastError?.message || 'Gemini could not generate the lesson.');
  error.status = lastError?.status || 502;
  throw error;
}

module.exports = async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const auth = await requireNegusAuth(req);
  if (!auth.ok) { console.warn('NEGUS daily psychology rejected: authentication required.'); return res.status(auth.status).json({ error: auth.error }); }
  console.info('NEGUS daily psychology generation request accepted.');

  // Reuse the same Gemini credential already used by NEGUS AI Chat.
  // OPENAI_API_KEY is the existing Vercel variable name for this Gemini key.
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.OPENAI_API_KEY;

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const day = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day)
      ? body.day
      : new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());
    const previousTopics = Array.isArray(body.previousTopics)
      ? body.previousTopics.filter(x => typeof x === 'string').slice(0, 30).map(x => x.slice(0, 140))
      : [];
    if (!apiKey) {
      const lesson = buildDailyFallbackLesson(day, previousTopics);
      console.warn('NEGUS daily psychology fallback served: Gemini API key is not configured.', { day, sections: lesson.sections.length });
      return res.status(200).json({ ok: true, day, lesson, model: 'NEGUS_CURATED_FALLBACK', fallback: true });
    }
    const prompt = `
You are the daily NEGUS Trading Psychology instructor. Generate ONE genuinely NEW, original, full training lesson for the date ${day} (Africa/Addis_Ababa). This must be freshly generated for this request, not selected from a fixed list, cycle, template bank, or previous lesson.

LANGUAGE AND AUDIENCE
- Write natural, correct, clear Amharic. Retain necessary Forex terms in English.
- Address one adult learner directly and respectfully.
- The learner trades EUR/USD intraday using Price Action + SMC + Fundamentals, D1/H4 context, H1 structure, M15 setup and M5 trigger.
- Integrate discipline, patience, verified data, no FOMO, capital protection, journal review, and the learner's risk rules without inventing a live market view.
- This is education, NOT a BUY/SELL signal and NOT a profit promise.

NOVELTY
- Choose a distinct, specific psychological skill/topic for today.
- Do not use or closely repeat any of these previous lesson topics:
${previousTopics.length ? previousTopics.map((x, i) => (i + 1) + '. ' + x).join('\n') : 'No previous topics supplied.'}
- Do not recycle yesterday's examples, metaphors, exercises, or wording. Build a new realistic Forex example and a different everyday-life example.
- Return a short memorable title that names the specific skill.

DEPTH AND REQUIRED CONTENT
- Create a substantial lesson that takes about 10–15 minutes to read. Aim for 900–1,200 Amharic words overall.
- Return EXACTLY 12 numbered sections (not 13, 14, or 15). Every one of the 12 sections must have a meaningful heading and a detailed explanation of at least 180 Amharic characters. Do not leave any section as a short note, fragment, or placeholder. The combined section content must be at least 3,600 characters.
- Cover: (1) exact psychological principle and definition, (2) why it matters to a trader, (3) how it appears internally/emotionally, (4) a realistic EUR/USD scenario with a decision walkthrough, (5) common mistakes and their consequences, (6) a practical mental framework, (7) application to D1/H4/H1/M15/M5, (8) managing emotions during an open trade, (9) response after a loss or win, (10) capital/risk discipline including SL, lot size, spread, margin, daily loss limit and minimum 1:2 R:R, (11) a different everyday-life example, (12) a practical exercise with clear steps, (13) self-assessment questions, (14) spiritual counsel consistent with Ethiopian Orthodox Christian values without claiming a Bible quotation unless exact reference and wording are known, and (15) one book-derived insight.
- The book insight may paraphrase ideas from Trading in the Zone (Mark Douglas), The Disciplined Trader (Mark Douglas), or Best Loser Wins (Tom Hougaard). Do not invent page numbers or present paraphrases as direct quotations. Name the book and clearly say it is a paraphrase.
- Keep practical and specific. Avoid generic motivational repetition.

OUTPUT
Return valid JSON only, with exactly these string fields:
{
  "title": "...",
  "quote": "...",
  "quoteSource": "...",
  "principle": "...",
  "bookSource": "...",
  "sections": [{"heading":"...","content":"..."}],
  "action": "...",
  "selfReview": "...",
  "exercise": "...",
  "spiritual": "...",
  "lifeExample": "...",
  "bookLesson": "..."
}
- sections must contain exactly 12 objects. Every content string must be at least 180 characters and substantial, not a sentence fragment. The combined section content must be at least 3,600 characters.
- quote must be an original short lesson motto, NOT a copyrighted book quote. quoteSource must say "የዛሬ ሥልጠና ማረጋገጫ" for an original motto.
- The JSON must be complete and syntactically valid.
`;
    const result = await generate(apiKey, prompt);
    console.info('NEGUS daily psychology generation succeeded.', {
      day,
      model: result.model,
      sections: result.lesson.sections.length,
      sectionCharacters: result.lesson.sections.reduce((sum, section) => sum + section.content.length, 0)
    });
    return res.status(200).json({ ok: true, day, lesson: result.lesson, model: result.model });
  } catch (error) {
    console.error('NEGUS daily psychology generation error; serving curated fallback:', error?.message || error);
    const fallbackDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const previousTopics = Array.isArray(body.previousTopics) ? body.previousTopics.filter(x => typeof x === 'string').slice(0, 30) : [];
    const lesson = buildDailyFallbackLesson(fallbackDay, previousTopics);
    console.warn('NEGUS daily psychology fallback served after provider failure.', { day: fallbackDay, sections: lesson.sections.length, chars: lesson.sections.reduce((n, section) => n + section.content.length, 0) });
    return res.status(200).json({ ok: true, day: fallbackDay, lesson, model: 'NEGUS_CURATED_FALLBACK', fallback: true, notice: 'Gemini is temporarily unavailable; a complete curated lesson is displayed.' });
  }
};

module.exports.config = { maxDuration: 60 };
