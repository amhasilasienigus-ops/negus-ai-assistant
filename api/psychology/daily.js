'use strict';

const { requireNegusAuth } = require('../_lib/negus-auth');

const ALLOWED_ORIGINS = new Set([
  'https://amhasilasienigus-ops.github.io',
  'https://negus-ai-assistant.vercel.app',
  'https://negus-ai-assistant-git-feature-single-pin-session-auth-negusai.vercel.app'
]);

const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];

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
  const required = ['title','quote','quoteSource','principle','bookSource','sections','action','selfReview','exercise','spiritual','lifeExample','bookLesson'];
  for (const key of required) if (!(key in lesson)) throw new Error('Missing field: ' + key);
  for (const key of required.filter(k => k !== 'sections')) {
    if (typeof lesson[key] !== 'string' || lesson[key].trim().length < 8) throw new Error('Invalid field: ' + key);
  }
  if (!Array.isArray(lesson.sections) || lesson.sections.length !== 7) throw new Error('The lesson must contain exactly 7 meaningful sections.');
  lesson.sections = lesson.sections.map((section, index) => {
    if (!section || typeof section.heading !== 'string' || typeof section.content !== 'string' ||
        section.heading.trim().length < 3 || section.content.trim().length < 180) throw new Error('Invalid lesson section ' + (index + 1));
    return { heading: section.heading.trim(), content: section.content.trim() };
  });
  const total = lesson.sections.reduce((sum, section) => sum + section.content.length, 0);
  if (total < 2200) throw new Error('The lesson is too short to be useful.');
  return lesson;
}


function buildDailyFallbackLesson(day, previousTopics = []) {
  const topics = [
    ['የአሸናፊ አስተሳሰብን በዲሲፕሊን መገንባት','አሸናፊ ትሬደር የሚያስበው ስለ አንድ ትሬድ ትርፍ ብቻ ሳይሆን ስለ ተደጋጋሚ ጥራት ያለው ውሳኔ ነው።'],
    ['FOMOን ወደ ትዕግሥት መቀየር','የራስህ እድል በግድ አትፈጥር፤ የተሟላ setup ሲመጣ በእቅድህ መሠረት ተግባር ውሰድ።'],
    ['በራስ መተማመንን በማስረጃ ማጠናከር','እውነተኛ መተማመን ከተማርከው፣ ከተለማመድከውና ከተረጋገጠ ማስረጃ ይመጣል።'],
    ['በትርፍ በኋላ ዲሲፕሊንን መጠበቅ','ትርፍ የተሻለ ዝግጅት እንድታደርግ የሚያበረታታ ውጤት ነው፤ ከእቅድ ውጭ አደጋ ለመጨመር ፈቃድ አይደለም።'],
    ['ትዕግሥትን የባለሙያ ጥንካሬ ማድረግ','መጠበቅ እንቅስቃሴ አልባነት አይደለም፤ ማስረጃን መለየትና ካፒታልን መጠበቅ ነው።'],
    ['የስሜት ቁጥጥርን ማሻሻል','ስሜትህን ማወቅ የውሳኔ ነፃነትህን ያጠናክራል፤ በስሜት ሳይሆን በህግ መመራትን ትለማመዳለህ።'],
    ['የትሬድ ጆርናልን ወደ ዕድገት መቀየር','ጆርናልህ የዕድገት መለኪያ ነው፤ በየቀኑ አንድ ጥሩ ልምድ ማሻሻል የረጅም ጊዜ ብቃትን ይገነባል።'],
    ['የተሟላ setupን በልበ ሙሉነት መጠበቅ','የራስህ የጥራት መለኪያ ከገበያው ፍጥነት ይበልጣል፤ ማስረጃ ሲሟላ ብቻ ተግባር ውሰድ።'],
    ['ከእያንዳንዱ ትሬድ በጥበብ መማር','ውጤቱ ምንም ቢሆን የውሳኔ ሂደትህን መመርመር ችሎታህን ያሳድጋል፤ ዛሬ የተማርከው ነገ የተሻለ ምርጫ ያደርግልሃል።'],
    ['የገበያ ዕቅድን በእርጋታ መከተል','በቅድሚያ የተዘጋጀ እቅድ የአእምሮ ጫናን ያቀልላል፤ የተወሰነ መመሪያ ሲኖር ውሳኔህ ይጠራል።'],
    ['ስኬትን በሂደት መለካት','የስኬት መሠረት የሚታየው ትርፍ ብቻ ሳይሆን የሚደገም ዲሲፕሊን፣ የተጠበቀ ካፒታልና የተሻለ ውሳኔ ነው።']
  ];
  const dayNumber = Number(String(day).replace(/-/g,'')) || 1;
  let topic = topics[Math.abs(dayNumber) % topics.length];
  for (let n = 0; n < topics.length; n++) {
    const candidate = topics[(Math.abs(dayNumber) + n) % topics.length];
    if (!previousTopics.some(item => String(item).includes(candidate[0]))) { topic = candidate; break; }
  }
  const [title, principle] = topic;
  const sections = [
    { heading:'የዛሬው የአሸናፊ አስተሳሰብ', content: title + ' ማለት በገበያ ላይ በራስ መተማመንን በተግባር ማሳየት ነው። ' + principle + ' በየቀኑ የምትወስነው ጥራት ያለው ውሳኔ የረጅም ጊዜ ችሎታህን ይገነባል። ራስህን ከሌሎች ጋር አታወዳድር፤ ከትናንትናው ራስህ ጋር አወዳድር። ዛሬ አንድ ደረጃ የተሻለ ሂደት መከተል የስኬት ግንባታ ነው።' },
    { heading:'ይህ ችሎታ ለምን ያስፈልጋል?', content:'EUR/USD በተለያዩ የጊዜ ክፈፎችና በዜና ሁኔታ ይንቀሳቀሳል። በስሜት የሚመራ ነጋዴ እያንዳንዱን እንቅስቃሴ እድል ብሎ ሊቆጥር ይችላል፤ የተዘጋጀ ነጋዴ ግን የራሱን setup ይጠብቃል። ይህ ትዕግሥት ካፒታልን ይጠብቃል፣ የውሳኔ ግልጽነትን ያሳድጋል፣ በተደጋጋሚ የሚሠራ ልምድንም ይገነባል። የምትቆጣጠረው የገበያውን አቅጣጫ ሳይሆን የራስህን ዝግጅት ነው።' },
    { heading:'የአእምሮ ምልክቶችን በጥበብ መለየት', content:'በልበ ሙሉነት ስትሠራ አእምሮህ የተረጋጋ ይሆናል፤ ሲጨነቅ ግን ቻርቱን ደጋግሞ ማየት፣ በፍጥነት መግባት ወይም የተጻፈውን ዕቅድ መቀየር ሊፈልግ ይችላል። ይህን ስታስተውል ራስህን አመስግን፤ ምልክቱን ቀድመህ ማየት ቁጥጥርህን ያጠናክራል። ሶስት ጊዜ በቀስታ ተንፍስ፣ የዛሬን የግብ ሐሳብ አንብብ፣ ከዚያ checklist ተመለስ።' },
    { heading:'የEUR/USD ተግባራዊ ምሳሌ', content:'EUR/USD በM5 ላይ ፈጣን እንቅስቃሴ አሳይቶ የቀድሞ swing high ቢሰብር፣ በችኮላ ከመግባት ይልቅ D1/H4 አውድን፣ H1 መዋቅርንና M15 setupን አረጋግጥ። የተዘጋ M5 ሻማ ማረጋገጫ እና የተገቢ የrisk መጠን ሲኖር ብቻ ውሳኔ ውሰድ። ዋጋው ከሄደ በልበ ሙሉነት ተወው፤ ቀጣይ የተሟላ እድል ይመጣል።' },
    { heading:'የባለሙያ የውሳኔ ሥርዓት', content:'ከEntry በፊት አራት ነገሮችን አረጋግጥ፦ የገበያ አውድ፣ የመዋቅር ማስረጃ፣ የተጻፈ Stop Loss/Target እና የወጪ ግምት። Spread፣ slippage፣ margin እና net R:R በትክክል አስላ። በአሁኑ የNEGUS ዕቅድ ከ$50 በታች ሂሳብ የቀን ገደብ $0.85 እና ከፍተኛ 2 ትሬዶች ነው፤ ይህን ማክበር የባለሙያነት ምልክት ነው። የተሟላ 1:2 net R:R ካልተገኘ WAIT በል።' },
    { heading:'የዛሬ ልምምድና ራስ-ግምገማ', content:'ከቻርት በፊት የዛሬን የአእምሮ ግብ በአንድ ዓረፍተ ነገር ጻፍ። ከዚያ ስሜትህን ከ1–10 መዝን፤ የማስረጃ ሁኔታንና የrisk ስሌትን አረጋግጥ። በቀኑ መጨረሻ ሶስት ጥያቄዎችን መልስ፦ የትኛውን ጥሩ ልምድ አሳየሁ? የትኛውን አንድ ነገር አሻሽላለሁ? ነገ ምን በተሻለ ሁኔታ እፈጽማለሁ? መልሶችህን በJournal አስቀምጥ።' },
    { heading:'የሕይወት ጥበብና የስኬት መርህ', content:'አንድ ሙዚቀኛ በየቀኑ በትንሽ ልምምድ ክህሎቱን እንደሚያዳብር፣ ትሬደርም በየቀኑ በትክክለኛ ውሳኔ የሙያ ብቃቱን ያሳድጋል። በጸሎት፣ በትሕትናና በምስጋና ልብህን አረጋጋ፤ የተሰጠህን ጊዜና እውቀት በጥበብ ተጠቀም። የረጅም ጊዜ ስኬት በትዕግሥትና በተደጋጋሚ ጥሩ ልምድ ይገነባል።' }
  ];
  const extensions = [
    ' በተግባር ይህን ችሎታ ለማዳበር ከገበያ ክፍት በፊት የምትጠብቀውን አንድ የባህሪ ህግ ጻፍ። ህጉን በቻርት ላይ በማየት ብቻ ሳይሆን በተግባር በመከተል እውቀትህን ወደ ልምድ ቀይር። በዚህ መንገድ በራስ መተማመንህ በማስረጃ ላይ ይመሠረታል።',
    ' ለምሳሌ በአንድ ቀን ሁለት ጥሩ setup ባይመጡም የቀኑ ሥራህ አልከሸፈም። የገበያውን ሁኔታ በትክክል መመዝገብ፣ ያልተሟላ እድልን መተውና ካፒታልን መጠበቅ የተሳካ የሥራ ቀን ነው። የስኬት መለኪያህን ከትርፍ ብቻ ወደ የውሳኔ ጥራት አስፋ።',
    ' የስሜት መጠንህ ከ7/10 በላይ ከሆነ በቀጥታ ወደ Entry አትሂድ። ለአምስት ደቂቃ ከቻርቱ ራቅ፣ ውሃ ጠጣ፣ የምትፈልገውን ውጤት ሳይሆን የሚታየውን ማስረጃ ጻፍ። ከዚያ በተረጋጋ አእምሮ ወደ checklist ተመለስ።',
    ' ይህን ምሳሌ በJournal ላይ በሶስት ክፍል መዝግብ፦ የታየው የገበያ እውነታ፣ የተነሳው ስሜት፣ የወሰድከው ውሳኔ። ውሳኔህ ትርፍ አስገኘ ወይም አላስገኘም ብለህ ብቻ አትፍረድ፤ ከመጀመሪያው ዕቅድ ጋር አወዳድር።',
    ' በየጊዜ ክፈፉ መካከል የሚታይ ግጭት ሲኖር በግድ አንዱን አቅጣጫ አትምረጥ። የትልቁ አውድ ግልጽ እስኪሆን ድረስ መጠበቅ የባለሙያ ትዕግሥት ነው። የሚታየውን ማስረጃ በተመሳሳይ መለኪያ መፈተሽ የውሳኔ ጥራትን ያሳድጋል።',
    ' በአነስተኛ ሂሳብ ላይ ዝቅተኛ lot መጠን ከተፈለገው አደጋ ጋር ካልተስማማ ትሬድን መተው ትክክለኛ የካፒታል ጥበቃ ነው። የStop Loss ርቀትን ለlot ማስማማት ብለህ በዘፈቀደ አትቀይር፤ የመዋቅር መሰረዣ ነጥብ እና የገንዘብ አደጋ አንድ ላይ መሟላት አለባቸው።',
    ' በመጨረሻ የዛሬን ስኬት በሶስት ነጥቦች ገምግም፦ የተከተልከው ህግ፣ የተማርከው አዲስ ነገር፣ ነገ የምታሻሽለው አንድ ባህሪ። በጸሎትና በምስጋና ቀንህን ዝጋ፤ የረጅም ጊዜ ብቃት በዚህ ዓይነት ተደጋጋሚ ልምምድ ይገነባል።'
  ];
  sections.forEach((section, index) => { section.content += extensions[index]; });

  return {
    title, quote:'በጥበብ የተመራ ዲሲፕሊን የስኬት መሠረት ነው።',
    quoteSource:'የNEGUS ዕለታዊ አዎንታዊ ማረጋገጫ',
    principle, bookSource:'Mark Douglas · Trading in the Zone — የሐሳብ ማጠቃለያ',
    sections,
    action:'ዛሬ በማስረጃ ተመርተህ ውሳኔ ውሰድ፤ የተሟላ setup ሲኖር ብቻ ተግባር ፈጽም። የዲሲፕሊንህን ጥራት በJournal መዝግብ።',
    selfReview:'ዛሬ የትኛውን ጥሩ የነጋዴ ልምድ አሳየሁ? የዲሲፕሊን ደረጃዬን እንዴት አሳድጋለሁ?',
    exercise:'የዛሬን ግብ ጻፍ፤ ስሜትህን ከ1–10 መዝን፤ D1/H4/H1/M15/M5 ማስረጃን፣ SL፣ spreadና net R:R አረጋግጥ፤ በJournal አንድ የተማርከውን መዝግብ።',
    spiritual:'በጸሎትና በምስጋና ቀንህን ጀምር። በትሕትና እውቀትህን አሳድግ፤ በትዕግሥትና በሐቀኝነት የምትወስነው ውሳኔ የሕይወትህን ጥራት ያጠናክራል።',
    lifeExample:'ሙዚቀኛ በየቀኑ በተደጋጋሚ ልምምድ ክህሎቱን እንደሚያዳብር፣ ትሬደርም በየቀኑ በጥራት ያለው ውሳኔ ብቃቱን ያሳድጋል።',
    bookLesson:'Trading in the Zone የሚያበረታታው የአንድ ትሬድ ውጤትን ከውሳኔ ሂደት መለየት ነው። ይህ የመጽሐፉ ሐሳብ ማጠቃለያ ነው፤ ቀጥተኛ ጥቅስ አይደለም።'
  };
}

async function generate(day, previousTopics = []) {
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
  const sections = blocks.map(item => ({ heading: item[0], content: item[1] }));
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
  // Bound every provider attempt so a slow Gemini response cannot hold the page
  // in a permanent "generating" state or consume the full Vercel function window.
  for (const model of MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.85,
            topP: 0.9,
            maxOutputTokens: 4096,
            responseMimeType: 'application/json'
          }
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        lastError = { status: response.status, message: data?.error?.message || 'Gemini request failed.', model };
        console.warn('NEGUS Gemini model unavailable; trying bounded fallback.', lastError);
        if (![429, 500, 502, 503, 504].includes(response.status)) break;
        continue;
      }
      const text = getText(data);
      if (!text) {
        lastError = { status: 502, message: 'Gemini returned an empty lesson.', model };
        continue;
      }
      try {
        return { lesson: parseLesson(text), model };
      } catch (parseError) {
        lastError = { status: 502, message: parseError?.message || 'Gemini lesson did not meet the required structure.', model };
        console.warn('NEGUS Gemini lesson rejected by quality validation.', lastError);
      }
    } catch (error) {
      lastError = { status: 0, message: error?.name === 'TimeoutError' ? 'Gemini response timed out.' : (error?.message || 'Generation failed.'), model };
      console.warn('NEGUS Gemini attempt failed; trying bounded fallback.', lastError);
    }
  }
  console.error('NEGUS daily psychology provider attempts exhausted; curated lesson will be served.', lastError);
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
You are NEGUS, a professional and encouraging daily Trading Psychology instructor. Create ONE fresh lesson for ${day} in Africa/Addis_Ababa.

LANGUAGE AND ATTITUDE
- Write fluent, natural, grammatically correct Amharic. Keep essential Forex terms in English.
- Speak to the learner with respect, confidence, warmth and a constructive, winning mindset.
- Use positive, abundant, empowering language: growth, mastery, patience, confidence, excellence, opportunity, gratitude, progress and disciplined success.
- Avoid fear-heavy, shaming, defeatist or excessively negative wording. Explain risks calmly as matters a skilled trader can manage.
- Do not promise profits, guaranteed wins or certain market outcomes. Define winning as consistent execution, capital care and continuous improvement.

LEARNER CONTEXT
- EUR/USD intraday; Price Action + SMC + Fundamentals.
- Workflow: D1/H4 context, H1 structure, M15 setup, M5 trigger.
- Include practical market psychology, a realistic EUR/USD example, actionable exercise and review.
- Respect capital protection, verified data, no FOMO, spread/margin/costs and the NEGUS risk plan. Never invent live prices or news.
- Education only, not a BUY/SELL signal.

DAILY NOVELTY
- Choose one specific, useful psychological skill for today.
- Avoid repeating these recent topics:
${previousTopics.length ? previousTopics.map((x, i) => (i + 1) + '. ' + x).join('\\n') : 'No previous topics supplied.'}
- Do not reuse the same example, metaphor or exercise from a previous lesson.

LENGTH AND DEPTH
- Target a focused 5–7 minute lesson, approximately 450–600 Amharic words.
- Return EXACTLY 7 substantial sections. Each section needs a meaningful heading and at least 180 characters of practical explanation. Combined section content must be at least 2,200 characters.
- Each section must teach something concrete; do not use headings-only, motivational filler or repeat the same idea.
- Structure the 7 sections around: (1) concept and winning mindset, (2) why it matters and internal signals, (3) realistic EUR/USD scenario and decision walkthrough, (4) common traps and a constructive response, (5) applying the skill through D1/H4/H1/M15/M5 and open-trade management, (6) capital/risk discipline with SL, lot size, spread, margin, daily loss cap and net minimum 1:2 R:R, (7) clear exercise and daily review.
- Add separate concise fields for action, selfReview, exercise, spiritual, lifeExample and bookLesson. The spiritual counsel should be respectful of Ethiopian Orthodox Christian values. Book insight may accurately paraphrase Mark Douglas (Trading in the Zone / The Disciplined Trader), Brett Steenbarger or Tom Hougaard (Best Loser Wins); identify the book and state that it is a paraphrase, never fabricate a quotation or page number.
- Keep the entire lesson focused, practical, encouraging and coherent. No repeated generic affirmations.

OUTPUT
Return valid JSON only:
{
  "title":"...",
  "quote":"...",
  "quoteSource":"...",
  "principle":"...",
  "bookSource":"...",
  "sections":[{"heading":"...","content":"..."}],
  "action":"...",
  "selfReview":"...",
  "exercise":"...",
  "spiritual":"...",
  "lifeExample":"...",
  "bookLesson":"..."
}
- Exactly 7 section objects. Each content >=180 characters; combined section content >=2,200 characters.
- quote must be an original short NEGUS affirmation, not a copyrighted quotation.
- Complete valid JSON only.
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
