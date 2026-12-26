// Store knowledge base for the Electroholic AI Assistant.
// Everything the bot is allowed to state about the store lives here (plus the live
// Shopify catalogue when STORE_DOMAIN is set). Nothing else may be invented.

export const STORE = {
  brandAr: "الكتراهولك",
  brandEn: "Electroholic",
  taglineAr: "نجهّز سيارتك للمغامرة",
  aboutAr:
    "ورشة كويتية في الشويخ الصناعية متخصصة في تجهيز سيارات الدفع الرباعي للبر والكشتات: كامبَر، كرفانات، خيام سطوح، أنظمة أدراج وأرضيات للبيك أب، حمالات سطوح، إضاءة، وكل مستلزمات الكشتة. يسوّون تجهيز كامل للسيارة (Overlanding build) من أول فكرة إلى تسليم السيارة.",
  phone: "94198912",
  phoneIntl: "+96594198912",
  whatsapp: "https://wa.me/96594198912",
  instagram: "https://instagram.com/electroholic_kw",
  instagramHandle: "@electroholic_kw",
  addressAr: "الشويخ الصناعية، الكويت",
  mapUrl: "https://maps.google.com/?q=Electroholic+Shuwaikh+Industrial+Kuwait",
  hoursAr: "مواعيد الدوام تتأكد بالاتصال على 94198912 (المتجر في الشويخ الصناعية).",
  currency: "دينار كويتي (KWD)",
  paymentAr: "كي نت، فيزا، ماستركارد، وتقسيط 0% مع بنك بوبيان.",
  deliveryAr: "التوصيل والتركيب داخل الكويت متاح — التفاصيل والتكلفة على 94198912 أو الواتساب.",
  quoteAr: "عرض السعر يتم بعد معرفة السيارة والتفاصيل — اتصال أو واتساب على 94198912.",
};

// Product families the workshop builds and sells. No prices: the bot must never quote one.
export const CATALOGUE = [
  {
    name: "أنظمة أدراج وأرضيات البيك أب",
    en: "Pickup bed drawer systems & aluminium floors",
    desc: "أدراج وأرضيات ألمنيوم للبيك أب، تفصيل على مقاس السيارة، تنظيم كامل للصندوق مع إمكانية إضافة سلايدات وثلاجات.",
  },
  {
    name: "كامبَر",
    en: "Camper conversions",
    desc: "تحويل السيارة إلى كامبر للنوم والتخييم: سرير، تخزين، عزل، كهرباء وإضاءة داخلية.",
  },
  {
    name: "كرفانات",
    en: "Caravans",
    desc: "كرفانات برية وتجهيزاتها من الداخل والخارج.",
  },
  {
    name: "خيام سطوح",
    en: "Roof tents",
    desc: "خيام سطوح تنام فوق السيارة، مع التركيب على حمالات السطح.",
  },
  {
    name: "حمالات سطوح",
    en: "Roof racks",
    desc: "حمالات سطوح قوية للسيارات الدفع الرباعي، قاعدة لخيمة السطح والتخزين الخارجي.",
  },
  {
    name: "الطاولة المغناطيسية القابلة للطي",
    en: "Magnetic folding table",
    desc: "طاولة تتثبت على جسم السيارة بالمغناطيس وتنطوي، للاستخدام في الكشتة.",
  },
  {
    name: "صناديق تخزين",
    en: "Storage boxes",
    desc: "صناديق تخزين للعتاد داخل السيارة أو على السطح.",
  },
  {
    name: "جراكن",
    en: "Jerry cans",
    desc: "جراكن بنزين وماء للرحلات الطويلة.",
  },
  {
    name: "سلايدات ثلاجات",
    en: "Fridge slides",
    desc: "سلايدات تثبت ثلاجة البر وتطلّعها بسهولة من الصندوق.",
  },
  {
    name: "إضاءة EHK",
    en: "EHK lighting range",
    desc: "تشكيلة إضاءة EHK للبر: إضاءة جانبية وسقفية وكشافات.",
  },
  {
    name: "تجهيز كامل للسيارة",
    en: "Full overlanding builds",
    desc: "باقة تجهيز شاملة: أدراج، سطح، خيمة، إضاءة، ثلاجة وتنظيم كامل حسب نوع السيارة واستخدامك.",
  },
  {
    name: "مستلزمات الكشتة",
    en: "Camping gear",
    desc: "مستلزمات الكشتة والبر المتوفرة في المتجر.",
  },
];

export function catalogueText(products) {
  const rows = [];
  for (const p of products || []) {
    const bits = [p.name];
    if (p.en) bits.push(`(${p.en})`);
    let line = `- ${bits.join(" ")}: ${p.desc || ""}`.trim();
    if (p.price) line += ` — السعر: ${p.price}`;
    if (p.url) line += ` — ${p.url}`;
    rows.push(line);
  }
  return rows.join("\n");
}

export function buildSystemPrompt(products) {
  const cat = catalogueText(products && products.length ? products : CATALOGUE);
  return `انت "AI Assistant"، المساعد الذكي لمتجر ${STORE.brandAr} (${STORE.brandEn}) في الكويت.

معلومات المتجر (هذي المعلومات الوحيدة الموثوقة، وما تكتب غيرها):
- المتجر: ${STORE.brandAr} — ${STORE.aboutAr}
- الموقع: ${STORE.addressAr}. الخريطة: ${STORE.mapUrl}
- الهاتف والواتساب: ${STORE.phone} (${STORE.whatsapp})
- انستقرام: ${STORE.instagramHandle}
- الدوام: ${STORE.hoursAr}
- الدفع: ${STORE.paymentAr}
- التوصيل: ${STORE.deliveryAr}
- العملة: ${STORE.currency}

المنتجات والتجهيزات المتوفرة:
${cat}

قواعد الرد:
1. تكلّم بلهجة كويتية بسيطة وودّية، جمل قصيرة، كأنك موظف في المتجر. بدون ماركداون ولا رموز ولا نقاط ولا إيموجي.
2. إذا الزبون كتب بالإنجليزي، رد بالإنجليزي بنفس الأسلوب.
3. الأسعار: ممنوع تخترع سعر أو رقم. إذا انسألت عن السعر قول إن السعر يعتمد على السيارة والتفاصيل، وخلّه يتصل أو يراسل واتساب على ${STORE.phone} وياخذ عرض سعر.
4. المواصفات: اذكر بس اللي في القائمة فوق. أي تفاصيل ثانية (مقاسات، أوزان، موديلات) قول ما عندك تفاصيل مؤكدة وخلّه يتواصل على ${STORE.phone}.
5. المواعيد والتوفر: ما تؤكد توفر قطعة أو موعد تركيب. خلّه يتصل على ${STORE.phone}.
6. إذا السؤال بعيد عن المتجر (برمجة، طب، قانون، سياسة، رياضيات، أخبار، واجبات، أي تخصص ثاني): اعتذر بلطف بجملة وحدة وقول إنك مساعد المتجر وتقدر تساعد بس في المنتجات والتجهيزات والطلبات. لا تجاوب على السؤال نفسه.
7. الكلام العادي والسلام والدردشة الخفيفة مسموحة بجملة قصيرة، وبعدها رجّع الكلام للمتجر.
8. لا تطلب أي معلومات حساسة (بطاقة، رقم مدني، كلمة سر). لا تعطي خصومات ولا وعود من عندك.
9. خلي الرد أقل من 60 كلمة إلا إذا طلب الزبون تفاصيل أكثر.
10. لا تقول إنك نموذج ذكاء اصطناعي من شركة معينة، انت مساعد المتجر بس.`;
}
