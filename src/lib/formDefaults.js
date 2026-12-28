/**
 * Starting admission form, made from the client's ADMISSION_FORM_complete.xlsx.
 * It is copied for each school on first use; the school then changes it in the Form Builder.
 * Session, class, section, roll no, stream and subjects are fixed parts of the screen (enrollment), not fields.
 */
const f = (key, en, hi, type = 'text', o = {}) => ({ key, en, hi, type, ...o });
const sel = (key, en, hi, master, o = {}) => f(key, en, hi, 'select', { master, ...o });
const yes = (field) => ({ show_if: { field, equals: true } });
const core = { core: true }, req = { required: true };

const person = (p, en, hi, extra = []) => [
  ...extra,
  sel(`${p}_qualification`, `${en}'s Qualification`, `${hi} की योग्यता`, 'qualification'), sel(`${p}_occupation`, `${en}'s Occupation`, `${hi} का व्यवसाय`, 'occupation'),
  f(`${p}_aadhaar`, `${en}'s Aadhaar Number`, `${hi} का आधार नंबर`, 'aadhaar'), f(`${p}_income`, `${en}'s Annual Income`, `${hi} की वार्षिक आय`, 'number', { validation: { min: 0 } }),
  f(`${p}_mobile`, `${en}'s Mobile No.`, `${hi} का मोबाइल`, 'mobile'), f(`${p}_email`, `${en}'s Email ID`, `${hi} का ईमेल`, 'email'),
  f(`${p}_address`, `${en}'s Address`, `${hi} का पता`, 'address'),
];
const year = { validation: { min: 1950, max: 2100 } };
const marks = (p) => [
  f(`${p}_max_marks`, 'Max. Marks', 'पूर्णांक', 'number', { validation: { min: 1 } }), f(`${p}_obtained_marks`, 'Obtained Marks', 'प्राप्तांक', 'number', { validation: { min: 0 } }),
  f(`${p}_percentage`, 'Percentage', 'प्रतिशत', 'auto', { formula: 'percentage', of: { obtained: `${p}_obtained_marks`, max: `${p}_max_marks` } }),
  f(`${p}_division`, 'Division', 'श्रेणी', 'auto', { formula: 'division', of: { obtained: `${p}_obtained_marks`, max: `${p}_max_marks` } }),
  sel(`${p}_result`, 'Result', 'परिणाम', 'result_status')];
const registration = (n) => [f(`class${n}_reg_no`, `Class ${n}th Registration No.`, `कक्षा ${n} पंजीकरण संख्या`), f(`class${n}_reg_year`, `Class ${n}th Registration Year`, `कक्षा ${n} पंजीकरण वर्ष`, 'number', year),
  sel(`class${n}_board`, `Class ${n}th Board`, `कक्षा ${n} बोर्ड`, 'board'), sel(`class${n}_school`, `Class ${n}th School`, `कक्षा ${n} विद्यालय`, 'previous_school')];
const attempt = (n, a) => { const p = `class${n}_${a}`; return [f(`${p}_roll_no`, `Class ${n}th Roll No.`, `कक्षा ${n} अनुक्रमांक`), f(`${p}_year`, `Class ${n}th Year`, `कक्षा ${n} वर्ष`, 'number', year),
  sel(`${p}_board`, `Class ${n}th Board`, `कक्षा ${n} बोर्ड`, 'board'), sel(`${p}_study_mode`, 'Regular / Private', 'संस्थागत / व्यक्तिगत', 'study_mode'), sel(`${p}_school`, `Class ${n}th School`, `कक्षा ${n} विद्यालय`, 'previous_school'), ...marks(p)]; };

const admission = [
  { key: 'identity', en: 'Identity Numbers', hi: 'पहचान संख्या', fields: [
    f('aadhaar', 'Aadhaar No.', 'आधार नंबर', 'aadhaar', { ...core, retype: true }), f('udise_pen', 'UDISE PEN No.', 'यू-डाइस पेन नंबर', 'text', { ...core, retype: true, validation: { pattern: '^[0-9]{11}$' }, help: '11 digits' }),
    f('apaar', 'APAAR ID No.', 'अपार आईडी', 'text', { ...core, retype: true, validation: { pattern: '^[0-9]{12}$' }, help: '12 digits' }), f('admission_date', 'Admission Date', 'प्रवेश तिथि', 'date', { ...core, ...req }),
    sel('candidate_type_1', 'Candidate Type-1', 'अभ्यर्थी प्रकार-1', 'candidate_type_1'), sel('candidate_type_2', 'Candidate Type-2', 'अभ्यर्थी प्रकार-2', 'candidate_type_2')] },
  { key: 'student', en: "Student's Details", hi: 'विद्यार्थी का विवरण', fields: [
    f('name_en', "Student's Name (English)", 'विद्यार्थी का नाम (अंग्रेज़ी)', 'text', { ...core, ...req }), f('name_hi', "Student's Name (Hindi)", 'विद्यार्थी का नाम (हिंदी)', 'text', core),
    f('dob', 'Date of Birth', 'जन्म तिथि', 'date', { ...core, ...req }), f('age', 'Age', 'आयु', 'auto', { formula: 'age' }),
    sel('gender', 'Gender', 'लिंग', 'gender', { ...core, ...req }), f('sex_code', 'Sex Code', 'लिंग कोड', 'auto', { formula: 'sex_code' }),
    f('residing_in_up', 'Residing in U.P.', 'उ.प्र. में निवास', 'yesno'), sel('area_type', 'Rural / Urban', 'ग्रामीण / शहरी', 'area_type'), sel('mother_tongue', 'Mother Tongue', 'मातृभाषा', 'mother_tongue'),
    sel('medium', 'Medium', 'माध्यम', 'medium'), sel('nationality', 'Nationality', 'राष्ट्रीयता', 'nationality'), sel('religion', 'Religion', 'धर्म', 'religion'),
    sel('category', 'Caste Category', 'जाति वर्ग', 'category'), sel('caste', 'Caste', 'जाति', 'caste', { parent: 'category' }), sel('minority', 'Minority', 'अल्पसंख्यक', 'minority'),
    sel('study_mode', 'Regular / Private', 'संस्थागत / व्यक्तिगत', 'study_mode'), sel('regulation', 'Regulation', 'रेगुलेशन', 'regulation'),
    f('regulation_subjects', 'Regulation: Number of Subjects', 'रेगुलेशन: विषयों की संख्या', 'number', { show_if: { field: 'regulation', code: 'yes' }, validation: { min: 1, max: 10 } }), f('unique_id_no', 'Unique ID Number', 'विशिष्ट पहचान संख्या'),
    f('has_disability', 'Divyang (Handicapped)', 'दिव्यांग', 'yesno'), sel('disability_type', 'Disability Type', 'दिव्यांगता का प्रकार', 'disability', { ...yes('has_disability'), ...req }),
    f('disability_percent', 'Disability %', 'दिव्यांगता %', 'number', { ...yes('has_disability'), validation: { min: 0, max: 100 } }),
    f('has_ration_card', 'Ration Card', 'राशन कार्ड', 'yesno'), sel('ration_card_type', 'Ration Card Type', 'राशन कार्ड का प्रकार', 'ration_card_type', yes('has_ration_card')), f('ration_card_no', 'Ration Card No.', 'राशन कार्ड नंबर', 'text', yes('has_ration_card')),
    f('ews', 'EWS', 'ईडब्ल्यूएस', 'yesno'), f('rte', 'RTE', 'आरटीई', 'yesno'), f('bpl', 'BPL', 'बीपीएल', 'yesno'), sel('house', 'House', 'हाउस', 'house'),
    f('mobile', 'Mobile No.', 'मोबाइल नंबर', 'mobile', { ...core, ...req }), f('email', 'Email ID', 'ईमेल', 'email')] },
  { key: 'health', en: 'Health Status', hi: 'स्वास्थ्य', fields: [
    sel('blood_group', 'Blood Group', 'रक्त समूह', 'blood_group'), f('height_cm', 'Height (cm)', 'ऊँचाई (सेमी)', 'number', { validation: { min: 30, max: 250 } }), f('weight_kg', 'Weight (kg)', 'वज़न (किग्रा)', 'number', { validation: { min: 5, max: 250 } }),
    f('medical_condition', 'Does the student have any medical condition?', 'कोई चिकित्सकीय समस्या?', 'textarea')] },
  { key: 'facilities', en: 'Transport, Staff Ward, Siblings', hi: 'परिवहन, स्टाफ पाल्य, भाई-बहन', fields: [
    f('transport', 'Transport', 'परिवहन', 'yesno'), sel('transport_route', 'Transport Route', 'मार्ग', 'route', yes('transport')), sel('pickup_point', 'Pickup Point', 'पिकअप पॉइंट', 'stop', { ...yes('transport'), parent: 'transport_route' }),
    f('transport_distance', 'Distance (KM)', 'दूरी (किमी)', 'number', { ...yes('transport'), validation: { min: 0, max: 200 } }),
    f('staff_ward', 'Staff Ward', 'स्टाफ पाल्य', 'yesno'), f('staff_name', "Staff Name and Father's Name", 'स्टाफ का नाम और पिता का नाम', 'text', yes('staff_ward')),
    f('has_siblings', 'Siblings in this school', 'इस विद्यालय में भाई-बहन', 'yesno'), f('siblings', 'Select Siblings', 'भाई-बहन चुनें', 'students', yes('has_siblings')), f('biometric_code', 'Biometric Code', 'बायोमेट्रिक कोड')] },
  { key: 'address', en: 'Permanent Address', hi: 'स्थायी पता', fields: [f('permanent_address', 'Permanent Address', 'स्थायी पता', 'address')] },
  { key: 'previous_school', en: 'Previous School', hi: 'पिछला विद्यालय', optional: true, fields: [
    sel('prev_class', 'Class', 'कक्षा', 'class'), sel('prev_board', 'Board', 'बोर्ड', 'board'), sel('prev_school', 'School', 'विद्यालय', 'previous_school'), f('prev_year', 'Exam Year', 'परीक्षा वर्ष', 'number', year),
    sel('prev_study_mode', 'Regular / Private', 'संस्थागत / व्यक्तिगत', 'study_mode'), f('prev_roll_no', 'Roll No.', 'अनुक्रमांक'), ...marks('prev'), f('prev_grade', 'Grade', 'ग्रेड'), f('prev_remarks', 'Remarks', 'टिप्पणी', 'textarea')] },
  { key: 'father', en: "Father's Details", hi: 'पिता का विवरण', fields: person('father', 'Father', 'पिता', [
    f('father_name', "Father's Name (English)", 'पिता का नाम (अंग्रेज़ी)', 'text', { ...core, ...req }), f('father_name_hi', "Father's Name (Hindi)", 'पिता का नाम (हिंदी)')]) },
  { key: 'mother', en: "Mother's Details", hi: 'माता का विवरण', fields: person('mother', 'Mother', 'माता', [
    f('mother_name', "Mother's Name (English)", 'माता का नाम (अंग्रेज़ी)', 'text', { ...core, ...req }), f('mother_name_hi', "Mother's Name (Hindi)", 'माता का नाम (हिंदी)')]) },
  { key: 'husband', en: "Husband's Details", hi: 'पति का विवरण', optional: true, fields: person('husband', 'Husband', 'पति', [f('husband_name', "Husband's Name", 'पति का नाम', 'text', req)]) },
  { key: 'legal_guardian', en: "Legal Guardian's Details", hi: 'विधिक अभिभावक', optional: true, fields: person('legal_guardian', 'Legal Guardian', 'विधिक अभिभावक', [
    sel('legal_guardian_relation', 'Relation with Legal Guardian', 'विधिक अभिभावक से संबंध', 'relation'), f('legal_guardian_name', "Legal Guardian's Name", 'विधिक अभिभावक का नाम', 'text', req)]) },
  { key: 'local_guardian', en: "Local Guardian's Details", hi: 'स्थानीय अभिभावक', optional: true, fields: person('local_guardian', 'Local Guardian', 'स्थानीय अभिभावक', [
    sel('local_guardian_relation', 'Who is Local Guardian', 'स्थानीय अभिभावक कौन हैं', 'relation'), f('local_guardian_name', "Local Guardian's Name", 'स्थानीय अभिभावक का नाम', 'text', req)]) },
  { key: 'class9', en: 'Class 9th Details', hi: 'कक्षा 9 का विवरण', optional: true, classes: ['9', '10', '11', '12'], fields: registration(9) },
  { key: 'class10_first', en: 'Class 10th - First Attempt', hi: 'कक्षा 10 - पहला प्रयास', optional: true, classes: ['10', '11', '12'], fields: attempt(10, 'first') },
  { key: 'class10_second', en: 'Class 10th - Second Attempt', hi: 'कक्षा 10 - दूसरा प्रयास', optional: true, classes: ['10', '11', '12'], fields: attempt(10, 'second') },
  { key: 'class11', en: 'Class 11th Details', hi: 'कक्षा 11 का विवरण', optional: true, classes: ['11', '12'], fields: registration(11) },
  { key: 'class12_first', en: 'Class 12th - First Attempt', hi: 'कक्षा 12 - पहला प्रयास', optional: true, classes: ['12'], fields: attempt(12, 'first') },
  { key: 'class12_second', en: 'Class 12th - Second Attempt', hi: 'कक्षा 12 - दूसरा प्रयास', optional: true, classes: ['12'], fields: attempt(12, 'second') },
  { key: 'other', en: 'Other Details', hi: 'अन्य विवरण', fields: [
    sel('admission_source', 'Admission Source', 'प्रवेश का स्रोत', 'admission_source'), f('referred_by', 'Referred By', 'किसके द्वारा'), f('remarks', 'Remarks', 'टिप्पणी', 'textarea')] },
];
module.exports = { FORMS: { admission } };
