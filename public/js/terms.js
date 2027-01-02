/** Words a new user may not know. A small "?" with this text appears beside them wherever they are a label or heading. */
import { L } from './core.js';

const TERMS = [
  [/^(SR No\.?|SR नंबर)$/, 'Scholar Register number. The permanent number of a student in the school register. It is given when the admission is verified.', 'स्कॉलर रजिस्टर नंबर। स्कूल रजिस्टर में विद्यार्थी का स्थायी नंबर। प्रवेश सत्यापित होने पर मिलता है।'],
  [/^(Admission No\.?|प्रवेश नंबर)$/, 'Given as soon as an admission is saved, before it is verified.', 'प्रवेश सेव होते ही मिलता है, सत्यापन से पहले।'],
  [/^(Student ID|छात्र आईडी)$/, 'Made by the software. The student also uses it as the username to log in.', 'सॉफ़्टवेयर खुद बनाता है। छात्र इसी से लॉगिन भी करता है।'],
  [/^(TC No\.?|TC नंबर)$/, 'Transfer Certificate number. A TC is given when a student leaves the school.', 'स्थानांतरण प्रमाण पत्र का नंबर। स्कूल छोड़ने पर TC दिया जाता है।'],
  [/^(PEN|UDISE PEN No\.?|यू-डाइस पेन नंबर)$/, 'Permanent Education Number: the 11-digit number of a student on the government UDISE+ portal.', 'परमानेंट एजुकेशन नंबर: सरकारी UDISE+ पोर्टल पर विद्यार्थी का 11 अंकों का नंबर।'],
  [/^(APAAR ID No\.?|APAAR|अपार आईडी)$/, 'The 12-digit "One Nation, One Student ID" given by the government.', 'सरकार की ओर से मिली 12 अंकों की "एक राष्ट्र, एक छात्र" आईडी।'],
  [/^(UDISE code|यू-डाइस कोड)$/, 'The 11-digit number the government gives to every school.', 'सरकार से हर स्कूल को मिला 11 अंकों का नंबर।'],
  [/^(Affiliation no\.|मान्यता संख्या)$/, 'The number your education board gave the school.', 'शिक्षा बोर्ड से स्कूल को मिला नंबर।'],
  [/^(RTE|आरटीई)$/, 'Right to Education: admission on a free seat under the RTE Act.', 'शिक्षा का अधिकार: RTE क़ानून के तहत नि:शुल्क सीट पर प्रवेश।'],
  [/^(EWS|ईडब्ल्यूएस)$/, 'Economically Weaker Section, as shown on the family’s certificate.', 'आर्थिक रूप से कमज़ोर वर्ग, जैसा परिवार के प्रमाण पत्र में है।'],
  [/^(BPL|बीपीएल)$/, 'Below Poverty Line, as shown on the family’s card.', 'गरीबी रेखा से नीचे, जैसा परिवार के कार्ड में है।'],
  [/^(Staff Ward|स्टाफ पाल्य)$/, 'The student is a child of somebody who works in this school.', 'विद्यार्थी इसी स्कूल के किसी कर्मचारी का बच्चा है।'],
  [/^(New \/ old|नया \/ पुराना)$/, 'New: joined the school this year. Old: was already studying here.', 'नया: इसी साल स्कूल में आया। पुराना: पहले से यहीं पढ़ रहा है।'],
  [/^(Stream|वर्ग)$/, 'The group of subjects in Class 11 and 12, such as Science, Commerce or Arts.', 'कक्षा 11 और 12 के विषयों का वर्ग, जैसे विज्ञान, वाणिज्य या कला।'],
  [/^(In quick form|छोटे फ़ॉर्म में)$/, 'Also ask for this in the short Quick admission form.', 'यह जानकारी छोटे "त्वरित प्रवेश" फ़ॉर्म में भी पूछें।'],
  [/^(Stop duplicates|डुप्लीकेट रोकें)$/, 'Warn when another student already has the same value.', 'दूसरे विद्यार्थी में यही जानकारी पहले से हो तो चेतावनी दें।'],
  [/^(Which records|कौन से रिकॉर्ड)$/, 'All: the whole school. Assigned classes: only the classes given to that teacher. Own: only the person’s own record.', 'सभी: पूरा स्कूल। दी गई कक्षाएँ: सिर्फ़ उस शिक्षक की कक्षाएँ। अपना: सिर्फ़ व्यक्ति का अपना रिकॉर्ड।'],
  [/^(Comes from|कहाँ से)$/, 'Default: set by the software. Group: set for all schools of your group. School: set by this school.', 'डिफ़ॉल्ट: सॉफ़्टवेयर से। समूह: आपके समूह के सभी स्कूलों के लिए। स्कूल: इसी स्कूल ने तय किया।'],
  [/^(Selected by default|पहले से चुना हुआ)$/, 'This choice is already filled in when a new form is opened.', 'नया फ़ॉर्म खुलने पर यह विकल्प पहले से भरा रहता है।'],
  [/^(Short code|छोटा कोड)$/, 'A few letters that stand for the school. Student IDs begin with it.', 'स्कूल की पहचान के कुछ अक्षर। छात्र आईडी इसी से शुरू होती है।'],
];
export const meaning = (label) => { const t = typeof label === 'string' && TERMS.find(([re]) => re.test(label.trim())); return t ? L(t[1], t[2]) : null; };
