/**
 * Starting roles given to every NEW school. They are only a starting point:
 * the school can rename, change, copy or delete them (except School Admin).
 *   '*'                -> every action of that module
 *   ['view','add']     -> those actions
 *   { a:[...], scope } -> with scope 'assigned' / 'own'
 */
const R = (a, scope) => ({ a, scope });
module.exports = [
  { name: 'School Admin', name_hi: 'स्कूल एडमिन', is_owner: true, description: 'Full control. Cannot be deleted or limited.' },
  { name: 'Principal', name_hi: 'प्रधानाचार्य', description: 'Sees everything, approves, cannot change roles or system settings.',
    allExcept: ['roles.add', 'roles.edit', 'roles.delete', 'users.delete', 'backup.import', 'settings.edit', 'school_profile.edit', 'forms.add', 'forms.edit', 'forms.delete'] },
  { name: 'Management', name_hi: 'प्रबंधन', description: 'Read school registers and review distribution reports.', perms: {
      registers: ['view'], students: ['view'], sr_tc: ['view']
  } },
  { name: 'Teacher', name_hi: 'शिक्षक', description: 'Only own classes / subjects.', perms: {
      students: R(['view', 'print'], 'assigned'), attendance: R(['view', 'add', 'edit', 'print'], 'assigned'),
      academics: R(['view', 'add', 'edit', 'print'], 'assigned'), lesson_tracking: R(['view', 'add', 'edit', 'print', 'export'], 'assigned'),
      exams: R(['view', 'add', 'edit', 'print'], 'assigned'), behaviour: R(['view', 'add', 'edit'], 'assigned'),
      timetable: R(['view', 'print'], 'assigned'), communication: R(['view', 'add'], 'assigned'),
      leave: R(['view', 'add'], 'own'), complaints: R(['view', 'add'], 'own'),
      calendar: ['view'], news_events: ['view'], library: ['view'], mobile_app: ['view'] } },
  { name: 'Accountant', name_hi: 'लेखाकार', description: 'Fees, follow-up and payroll.', perms: {
      fees: ['view', 'add', 'edit', 'print', 'export', 'import'], fee_followup: '*', payroll: ['view', 'add', 'edit', 'print', 'export'],
      students: ['view', 'print', 'export'], inventory: ['view'], calendar: ['view'], leave: R(['view', 'add'], 'own') } },
  { name: 'Office Clerk', name_hi: 'कार्यालय लिपिक', description: 'Admission, SR/TC, registers, post, visitors.', perms: {
      students: ['view', 'add', 'edit', 'print', 'export', 'import'], bulk_import: ['view', 'add', 'import'], sr_tc: ['view', 'add', 'edit', 'print', 'export'],
      certificates: ['view', 'add', 'print'], registers: ['view', 'add', 'edit', 'print', 'export'], postal: '*', visitors: '*',
      gate_pass: ['view', 'add', 'print'], calendar: ['view'], news_events: ['view', 'add', 'edit'], leave: R(['view', 'add'], 'own') } },
  { name: 'Librarian', name_hi: 'पुस्तकालयाध्यक्ष', description: 'Library only.', perms: {
      library: '*', students: ['view'], calendar: ['view'], leave: R(['view', 'add'], 'own') } },
  { name: 'Student', name_hi: 'छात्र', kind: 'student', description: 'Own records only (app / portal).', perms: {
      mobile_app: ['view'], attendance: R(['view'], 'own'), academics: R(['view'], 'own'), lesson_tracking: R(['view'], 'own'),
      exams: R(['view'], 'own'), fees: R(['view'], 'own'), timetable: R(['view'], 'own'), calendar: ['view'], news_events: ['view'],
      leave: R(['view', 'add'], 'own'), complaints: R(['view', 'add'], 'own'), library: ['view'] } },
  { name: 'Parent', name_hi: 'अभिभावक', description: 'Own child only (app / portal).', perms: {
      mobile_app: ['view'], attendance: R(['view'], 'own'), academics: R(['view'], 'own'), exams: R(['view'], 'own'),
      fees: R(['view'], 'own'), timetable: R(['view'], 'own'), calendar: ['view'], news_events: ['view'],
      leave: R(['view', 'add'], 'own'), complaints: R(['view', 'add'], 'own'), communication: R(['view'], 'own') } },
];
