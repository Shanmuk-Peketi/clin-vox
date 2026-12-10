// Romanize Devanagari (Hindi) and Telugu script so the rule-based parser can read it.
// Chrome's speech recognition returns native script when the language is hi-IN or te-IN,
// e.g. "मरीज़ का नाम सुनीता" or "పేషెంట్ పేరు లక్ష్మి". This turns those into the
// romanized Hinglish / Tenglish the parser already understands ("patient ka naam sunita").
// Pure functions, no DOM: shared by the browser, the server and the tests.
import { FORMULARY } from './clinical.js';

const INDIC_RE = /[ऀ-ॿఀ-౿]/;
const WORD_RE = /[ऀ-ॿఀ-౿‌‍]+/g;

// Normalized lookup key: no nukta, candrabindu -> anusvara, no zero-width joiners.
const key = (w) => w.normalize('NFD').replace(/[़఼‌‍]/g, '').replace(/ँ/g, 'ं').replace(/ఁ/g, 'ం').normalize('NFC');
const keyed = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [key(k), v]));

// ---------- whole-word dictionary (checked first) ----------
// Maps native-script words to the English / romanized keyword the parser looks for.
const KEYWORDS = keyed({
  // patient, name, age, honorifics
  'मरीज': 'patient', 'रोगी': 'patient', 'पेशेंट': 'patient', 'पेशंट': 'patient', 'पेसेंट': 'patient',
  'नाम': 'naam', 'नेम': 'name', 'है': 'hai', 'हैं': 'hai',
  'साल': 'saal', 'वर्ष': 'years', 'बरस': 'saal', 'उम्र': 'age', 'आयु': 'age', 'एज': 'age', 'इयर्स': 'years', 'ईयर्स': 'years',
  'जी': 'ji', 'श्री': 'shri', 'श्रीमती': 'shrimati', 'कुमारी': 'kumari',
  'పేషెంట్': 'patient', 'పేషంట్': 'patient', 'రోగి': 'patient',
  'పేరు': 'peru', 'నేమ్': 'name', 'ఏజ్': 'age', 'వయసు': 'age', 'వయస్సు': 'age', 'ఇయర్స్': 'years',
  'సంవత్సరాలు': 'years', 'సంవత్సరాల': 'years', 'సంవత్సరం': 'years', 'ఏళ్ళు': 'years', 'ఏళ్లు': 'years', 'ఏళ్ల': 'years', 'ఏళ్ళ': 'years',
  'గారు': 'garu', 'శ్రీ': 'sri', 'శ్రీమతి': 'srimati',

  // sex (native words and English "male"/"female" spoken in script)
  'पुरुष': 'male', 'आदमी': 'male', 'मेल': 'male', 'मर्द': 'male', 'लड़का': 'boy', 'बालक': 'boy',
  'महिला': 'female', 'औरत': 'female', 'स्त्री': 'female', 'फीमेल': 'female', 'लड़की': 'girl', 'बालिका': 'girl',
  'మగ': 'male', 'పురుషుడు': 'male', 'మగవాడు': 'male', 'మేల్': 'male', 'అబ్బాయి': 'boy', 'బాలుడు': 'boy',
  'ఆడ': 'female', 'స్త్రీ': 'female', 'మహిళ': 'female', 'ఆడది': 'female', 'ఫిమేల్': 'female', 'ఫీమేల్': 'female', 'అమ్మాయి': 'girl', 'బాలిక': 'girl',

  // units
  'एमजी': 'mg', 'मिलीग्राम': 'mg', 'एमएल': 'ml', 'मिलीलीटर': 'ml', 'ग्राम': 'g',
  'ఎంజి': 'mg', 'ఎంజీ': 'mg', 'ఎమ్జీ': 'mg', 'ఎమ్జి': 'mg', 'మిల్లీగ్రాములు': 'mg', 'మిల్లీగ్రాము': 'mg', 'మిల్లీగ్రామ్': 'mg', 'ఎంఎల్': 'ml', 'గ్రాములు': 'g',

  // English clinical words often spoken inside Hindi / Telugu
  'फीवर': 'fever', 'वायरल': 'viral', 'कफ': 'cough', 'कोल्ड': 'cold', 'हेडेक': 'headache', 'डायबिटीज': 'diabetes',
  'इन्फेक्शन': 'infection', 'इंफेक्शन': 'infection', 'बीपी': 'bp', 'शुगर': 'sugar', 'नॉर्मल': 'normal', 'नार्मल': 'normal',
  'टैबलेट': 'tablet', 'टेबलेट': 'tablet', 'सिरप': 'syrup', 'डायग्नोसिस': 'diagnosis', 'प्रिस्क्राइब': 'prescribe',
  'डेज': 'days', 'डेज़': 'days', 'वीक': 'week', 'वीक्स': 'weeks', 'डेली': 'daily', 'ट्वाइस': 'twice', 'टाइम्स': 'times',
  'आफ्टर': 'after', 'बिफोर': 'before', 'फूड': 'food', 'रिव्यू': 'review', 'फॉलो': 'follow', 'अप': 'up', 'एंड': 'and',
  'ఫీవర్': 'fever', 'వైరల్': 'viral', 'కఫ్': 'cough', 'కోల్డ్': 'cold', 'హెడేక్': 'headache', 'డయాబెటిస్': 'diabetes',
  'ఇన్ఫెక్షన్': 'infection', 'బీపీ': 'bp', 'బిపి': 'bp', 'షుగర్': 'sugar', 'నార్మల్': 'normal',
  'టాబ్లెట్': 'tablet', 'టాబ్లెట్స్': 'tablets', 'సిరప్': 'syrup', 'డయాగ్నోసిస్': 'diagnosis', 'ప్రిస్క్రైబ్': 'prescribe',
  'డేస్': 'days', 'వీక్': 'week', 'వీక్స్': 'weeks', 'డైలీ': 'daily', 'ట్వైస్': 'twice', 'టైమ్స్': 'times',
  'ఆఫ్టర్': 'after', 'బిఫోర్': 'before', 'ఫుడ్': 'food', 'రివ్యూ': 'review', 'ఫాలో': 'follow', 'అప్': 'up', 'అండ్': 'and',

  'हाई': 'high', 'లో': 'lo', 'హై': 'high', 'कंटिन्यू': 'continue', 'కంటిన్యూ': 'continue', 'కొనసాగించండి': 'continue', 'కొనసాగించాలి': 'continue',
  'దగ్గు': 'dagu', 'పొడి': 'podi',

  // vitals and contact (nurse intake)
  'टेम्परेचर': 'temperature', 'टेंपरेचर': 'temperature', 'तापमान': 'temperature', 'बुखार नापा': 'temperature', 'पल्स': 'pulse', 'नब्ज': 'pulse', 'नाड़ी': 'pulse',
  'वजन': 'weight', 'वेट': 'weight', 'किलो': 'kg', 'केजी': 'kg', 'ऑक्सीजन': 'oxygen', 'सैचुरेशन': 'saturation', 'मोबाइल': 'mobile', 'फोन': 'phone', 'नंबर': 'number',
  'ब्लड': 'blood', 'प्रेशर': 'pressure', 'नोट': 'note',
  'టెంపరేచర్': 'temperature', 'ఉష్ణోగ్రత': 'temperature', 'పల్స్': 'pulse', 'నాడి': 'pulse', 'బరువు': 'weight', 'వెయిట్': 'weight', 'కిలోలు': 'kg', 'కేజీ': 'kg', 'కిలో': 'kg',
  'ఆక్సిజన్': 'oxygen', 'మొబైల్': 'mobile', 'ఫోన్': 'phone', 'నంబర్': 'number', 'బ్లడ్': 'blood', 'ప్రెషర్': 'pressure', 'నోట్': 'note',
  'प्रिंट': 'print', 'प्रिन्ट': 'print', 'ప్రింట్': 'print', 'भेजो': 'send', 'भेजें': 'send', 'సెండ్': 'send', 'पिछली': 'last', 'पिछले': 'last', 'वही': 'same', 'లాస్ట్': 'last', 'అదే': 'same',

  'दवाई': 'davai', 'दवाइयां': 'davaiyan', 'दवाइयाँ': 'davaiyan', 'दवा': 'davai', 'मेडिसिन': 'medicine', 'प्रिस्क्रिप्शन': 'prescription', 'टाइम': 'time', 'वाली': 'vali',
  'మందులు': 'mandulu', 'మెడిసిన్': 'medicine', 'ప్రిస్క్రిప్షన్': 'prescription', 'టైమ్': 'time', 'టైం': 'time',

  'बाय': 'by', 'बाई': 'by', 'బై': 'by', 'ओवर': 'over',
  'भेज': 'send', 'भेजिए': 'send', 'भेजना': 'send', 'పంపండి': 'send', 'పంపు': 'send', 'పంపించండి': 'send', 'పంపిస్తున్నా': 'send',
  'పొద్దున': 'podduna', 'పొద్దున్నే': 'poddunne', 'ఉదయం': 'udayam', 'సాయంత్రం': 'sayantram', 'शाम को': 'shaam',
  'पढ़ो': 'read', 'पढ़ें': 'read', 'पढ़िए': 'read', 'చదవండి': 'read', 'చదువు': 'read', 'పఫ్స్': 'puffs', 'पफ': 'puffs', 'पफ्स': 'puffs', 'ఇన్హేలర్': 'inhaler', 'इनहेलर': 'inhaler',

  // voice commands on the review screen
  'कन्फर्म': 'confirm', 'कंफर्म': 'confirm', 'कनफर्म': 'confirm', 'सेव': 'save', 'डिस्कार्ड': 'discard', 'कैंसल': 'cancel', 'रद्द': 'radd',
  'रीड': 'read', 'बैक': 'back', 'रिमूव': 'remove', 'डिलीट': 'delete', 'हटाओ': 'hatao', 'हटा': 'hatao', 'हटाएं': 'hatao', 'हटा दो': 'hatao',
  'ऐड': 'add', 'एड': 'add', 'जोड़ो': 'add', 'जोड़ें': 'add', 'चेंज': 'change', 'बदलो': 'change', 'टू': 'to', 'मत': 'mat', 'नहीं': 'nahin', 'ना': 'na', 'फिर': 'phir',
  'కన్ఫర్మ్': 'confirm', 'కన్ఫామ్': 'confirm', 'సేవ్': 'save', 'డిస్కార్డ్': 'discard', 'క్యాన్సిల్': 'cancel', 'రద్దు': 'radd',
  'రీడ్': 'read', 'బ్యాక్': 'back', 'రిమూవ్': 'remove', 'డిలీట్': 'delete', 'తీసేయి': 'teeseyi', 'తీసేయండి': 'teeseyi',
  'యాడ్': 'add', 'చేంజ్': 'change', 'ఛేంజ్': 'change', 'టు': 'to', 'వద్దు': 'vaddu', 'కాదు': 'kaadu', 'చేయకు': 'cheyyaku', 'మళ్ళీ': 'malli', 'మళ్లీ': 'malli',

  // Hindi words whose usual Hinglish spelling differs from a letter-by-letter romanization
  'पहले': 'pehle', 'में': 'mein', 'दिखाएं': 'dikhayein', 'दिखाएँ': 'dikhayein', 'दिखाइए': 'dikhaiye', 'दिखाइये': 'dikhaiye',
  'आइए': 'aaiye', 'आइये': 'aaiye', 'रोज': 'roz', 'रोजाना': 'rozana', 'सुबह': 'subah', 'शाम': 'shaam', 'दोपहर': 'dopahar',
});

// ---------- numbers ----------
const HI_NUMBERS = 'एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरेपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे'.split(' ');
const NUMBERS = keyed({
  ...Object.fromEntries(HI_NUMBERS.map((w, i) => [w, i + 1])),
  'पाँच': 5, 'छः': 6, 'छे': 6, 'पन्द्रह': 15, 'सौ': 100,
  'ఒకటి': 1, 'రెండు': 2, 'మూడు': 3, 'నాలుగు': 4, 'ఐదు': 5, 'అయిదు': 5, 'ఆరు': 6, 'ఏడు': 7, 'ఎనిమిది': 8, 'తొమ్మిది': 9,
  'పది': 10, 'పదకొండు': 11, 'పన్నెండు': 12, 'పదమూడు': 13, 'పద్నాలుగు': 14, 'పదిహేను': 15, 'పదహారు': 16, 'పదిహేడు': 17,
  'పద్దెనిమిది': 18, 'పందొమ్మిది': 19, 'పంతొమ్మిది': 19, 'ఇరవై': 20, 'ముప్పై': 30, 'ముప్ఫై': 30, 'నలభై': 40, 'యాభై': 50,
  'అరవై': 60, 'డెబ్బై': 70, 'ఎనభై': 80, 'తొంభై': 90, 'వంద': 100, 'వందల': 100, 'వందలు': 100,
});
// Words that are also ordinary words: Hindi "दो" = "give", "एक"/"ఒక" = "a". Kept as words;
// the parser turns them into numbers only when a unit follows ("do din", "oka roju").
const SOFT_NUMBERS = keyed({ 'दो': 'do', 'एक': 'ek', 'ఒక': 'oka' });

// ---------- Hinglish / Tenglish spellings used by the parser ----------
// A letter-by-letter romanization writes long vowels singly (बाद -> "bad", तीन -> "tin"),
// so a romanized word is matched to these by a loose key.
const VOCAB = `aaiye aana aani aaram aaru aath aayasam aayiye baad baagundi baar bukhaar bukhar chaar chaati chhaati daast dast
  gaaru haan jaari jari kaadu kamzori keellu khaansi khansi mootram naalugu naam nazla neellu neerasam paanch paani parhez phir
  phoolna raat raatri raavali saal saans saat seene sookhi takleef teen teeseyi theek thik ultee ulti vaanthulu vaanti vaaralu
  vaaram vaaraniki zaroorat zarurat zukaam zyada jyada moodu hafte hafta mahine mahina din dino dinon roju rojulu rojula varam
  varala nelalu nela nelala sarlu sarle varsham samvatsaralu khane khana khali pet dard sir sar kamar ghutno dast aur har
  ekkuva ekkuvaga takkuva thakkuva bagundi kam badha hua tarvata taruvata mundu tinna annam bhojanam parakadupuna dikhana
  dikhao randi ravali okasari avasaram avasaramaite aite ayite cheyyandi nahi nahin jwaram jvaram daggu tala noppi kadupu
  vanthulu virechanalu jalubu gonthu noppi`.split(/\s+/).filter(Boolean);
const loose = (w) => w.toLowerCase().replace(/aa/g, 'a').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
  .replace(/z/g, 'j').replace(/w/g, 'v').replace(/ph/g, 'f');
const VOCAB_BY_KEY = new Map(VOCAB.map((w) => [loose(w), w]));

// ---------- drug names spoken in script ----------
// "पैरासिटामोल" -> "pairasitamol", "మెట్ఫార్మిన్" -> "metpharmin": compare consonant skeletons with the formulary.
export function skeleton(w) {
  return w.toLowerCase()
    .replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/z/g, 'j').replace(/w/g, 'v')
    .replace(/([kgtdbcjs])h/g, '$1')
    .replace(/[aeiouy]/g, '')
    .replace(/(.)\1+/g, '$1');
}
// Built on first use, not at load time: clinical.js imports this module (to read native-script visits), so
// FORMULARY is not yet initialised while this module loads.
let drugBySkeleton = null;
function drugSkeletons() {
  if (drugBySkeleton) return drugBySkeleton;
  drugBySkeleton = new Map();
  for (const entry of FORMULARY) {
    for (const alias of [entry.name.toLowerCase(), ...entry.aliases]) {
      if (!/^[a-z]+$/.test(alias)) continue;
      const s = skeleton(alias);
      if (s.length >= 4 && !drugBySkeleton.has(s)) drugBySkeleton.set(s, alias);
    }
  }
  return drugBySkeleton;
}

// ---------- English medical words spoken in script ----------
// "गैस्ट्राइटिस" -> "gaistraitis" -> "gastritis", "హైపర్టెన్షన్" -> "haipartenshan" -> "hypertension".
const MEDICAL_WORDS = `gastritis gastroenteritis hypertension diabetes typhoid malaria dengue pneumonia bronchitis asthma migraine
  allergy allergic infection arthritis acidity anaemia anemia thyroid hypothyroidism tonsillitis pharyngitis sinusitis
  conjunctivitis dermatitis urinary tract viral bacterial fungal constipation jaundice hepatitis kidney stone cholesterol
  syrup capsule injection ointment cream drops inhaler nebulization report profile lipid sugar pressure checkup
  vertigo sprain fracture gastric ulcer eczema scabies psoriasis influenza covid tuberculosis bronchial wheezing`.split(/\s+/).filter(Boolean);
const WORD_BY_SKELETON = new Map();
for (const w of MEDICAL_WORDS) { const k = skeleton(w); if (k.length >= 3 && !WORD_BY_SKELETON.has(k)) WORD_BY_SKELETON.set(k, w); }
// Long skeletons are distinctive; short ones (dengue "dng", typhoid "tfd") also need the same first
// letter and a similar length, so ordinary Hindi / Telugu words are never replaced.
function medicalWord(latin) {
  const k = skeleton(latin);
  const w = WORD_BY_SKELETON.get(k);
  if (!w) return undefined;
  if (k.length >= 4) return w;
  const a = latin.replace(/^y(?=u)/, '');
  return a[0] === w[0] && Math.abs(a.length - w.length) <= 3 ? w : undefined;
}

// ---------- letter-by-letter romanization ----------
const DEV = {
  vowels: { 'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e' },
  signs: { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' },
  consonants: {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v',
    'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  },
  nukta: { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f' },
  anusvara: 'ं', candrabindu: 'ँ', virama: '्', nuktaSign: '़',
  digits: '०१२३४५६७८९',
  dropFinalA: true, // Hindi drops the inherent "a" at the end of a word: राजेश -> rajesh
};
const TEL = {
  vowels: { 'అ': 'a', 'ఆ': 'a', 'ఇ': 'i', 'ఈ': 'i', 'ఉ': 'u', 'ఊ': 'u', 'ఋ': 'ri', 'ఎ': 'e', 'ఏ': 'e', 'ఐ': 'ai', 'ఒ': 'o', 'ఓ': 'o', 'ఔ': 'au' },
  signs: { 'ా': 'a', 'ి': 'i', 'ీ': 'i', 'ు': 'u', 'ూ': 'u', 'ృ': 'ri', 'ె': 'e', 'ే': 'e', 'ై': 'ai', 'ొ': 'o', 'ో': 'o', 'ౌ': 'au' },
  consonants: {
    'క': 'k', 'ఖ': 'kh', 'గ': 'g', 'ఘ': 'gh', 'ఙ': 'n', 'చ': 'ch', 'ఛ': 'chh', 'జ': 'j', 'ఝ': 'jh', 'ఞ': 'n',
    'ట': 't', 'ఠ': 'th', 'డ': 'd', 'ఢ': 'dh', 'ణ': 'n', 'త': 't', 'థ': 'th', 'ద': 'd', 'ధ': 'dh', 'న': 'n',
    'ప': 'p', 'ఫ': 'ph', 'బ': 'b', 'భ': 'bh', 'మ': 'm', 'య': 'y', 'ర': 'r', 'ఱ': 'r', 'ల': 'l', 'ళ': 'l', 'వ': 'v',
    'శ': 'sh', 'ష': 'sh', 'స': 's', 'హ': 'h',
  },
  nukta: {},
  anusvara: 'ం', candrabindu: 'ఁ', virama: '్', nuktaSign: '఼',
  digits: '౦౧౨౩౪౫౬౭౮౯',
  dropFinalA: false, // Telugu keeps it: కృష్ణ -> krishna
};
const scriptOf = (ch) => (ch >= 'ఀ' && ch <= '౿' ? TEL : DEV);

function romanizeLetters(word) {
  const chars = [...word.normalize('NFD')].filter((c) => c !== '‌' && c !== '‍');
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const s = scriptOf(c);
    if (s.digits.includes(c)) { out += String(s.digits.indexOf(c)); continue; }
    if (c in s.vowels) { out += s.vowels[c]; continue; }
    if (c in s.consonants) {
      let cons = s.consonants[c];
      let j = i + 1;
      if (chars[j] === s.nuktaSign) { cons = s.nukta[c] || cons; j++; }
      out += cons;
      const next = chars[j];
      if (next in s.signs) { out += s.signs[next]; i = j; continue; }
      if (next === s.virama) { i = j; continue; }
      if (!(j >= chars.length && s.dropFinalA)) out += 'a'; // inherent vowel
      i = j - 1;
      continue;
    }
    if (c === s.anusvara) { out += i === chars.length - 1 && s === TEL ? 'm' : 'n'; continue; }
    if (c === s.candrabindu) { out += 'n'; continue; }
    // visarga, stray virama / nukta and other marks are dropped
  }
  return out;
}

function romanizeWord(word) {
  return romanizeWordRaw(word).replace(/^shr(?=[aeiou])/, (m) => (/[\u0C00-\u0C7F]/.test(word) ? 'sr' : m));
}

function romanizeWordRaw(word) {
  const k = key(word);
  if (k in KEYWORDS) return KEYWORDS[k];
  if (k in SOFT_NUMBERS) return SOFT_NUMBERS[k];
  if (k in NUMBERS) return `\u0001${NUMBERS[k]}\u0002`;
  const latin = romanizeLetters(word);
  const vocab = VOCAB_BY_KEY.get(loose(latin));
  if (vocab) return vocab;
  const drug = latin.length >= 5 ? drugSkeletons().get(skeleton(latin)) : undefined;
  if (drug) return drug;
  const medical = latin.length >= 5 ? medicalWord(latin) : undefined;
  return medical || latin;
}

// Join number words into one value: "छह सौ पचास" = 650, "యాభై ఎనిమిది" = 58.
// "दो तीन दिन" (2-3 days) is not merged: a number only joins when it fills an empty place.
function joinNumbers(text) {
  return text.replace(/\u0001\d+\u0002(?:\s+\u0001\d+\u0002)*/g, (run) => {
    const nums = run.match(/\d+/g).map(Number);
    const out = [];
    let cur = null;
    for (const n of nums) {
      if (cur === null) { cur = n; continue; }
      if (n === 100 && cur < 10) cur *= 100;
      else if (cur >= 100 && cur % 100 === 0 && n < 100) cur += n;
      else if (cur >= 20 && cur < 100 && cur % 10 === 0 && n < 10) cur += n;
      else { out.push(cur); cur = n; }
    }
    out.push(cur);
    return out.join(' ');
  });
}

/** Replace every Hindi/Telugu-script word with a romanized form. Latin text is left untouched. */
export function romanizeIndic(text) {
  const s = String(text || '');
  if (!INDIC_RE.test(s)) return s;
  const t = s
    .replace(/[।॥]/g, '.')
    .replace(/एम\s+जी/g, 'mg').replace(/एम\s+एल/g, 'ml').replace(/ఎం\s+జి|ఎం\s+జీ/g, 'mg').replace(/ఎం\s+ఎల్/g, 'ml')
    .replace(WORD_RE, romanizeWord);
  return joinNumbers(t).replace(/[\u0001\u0002]/g, '');
}
