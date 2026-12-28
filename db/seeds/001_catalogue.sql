-- =====================================================================
-- System catalogue: actions, modules, permissions, setting definitions.
-- Safe to run again (ON CONFLICT). New modules/actions are added here
-- by developers; schools then switch them on and give them to roles.
-- =====================================================================

INSERT INTO app_action (code, name_en, name_hi, sort_order) VALUES
 ('view',    'View',    'देखें',        1),
 ('add',     'Add',     'जोड़ें',       2),
 ('edit',    'Edit',    'बदलें',        3),
 ('delete',  'Delete',  'हटाएँ',        4),
 ('print',   'Print',   'प्रिंट',       5),
 ('export',  'Export',  'एक्सपोर्ट',    6),
 ('import',  'Import',  'इम्पोर्ट',     7),
 ('approve', 'Approve', 'स्वीकृत करें', 8)
ON CONFLICT (code) DO UPDATE SET name_en=EXCLUDED.name_en, name_hi=EXCLUDED.name_hi, sort_order=EXCLUDED.sort_order;

-- Modules. module_no = number in the agreement list. Groups have children.
INSERT INTO app_module (code, module_no, parent_code, name_en, name_hi, sort_order) VALUES
 -- System / foundation group
 ('system',         NULL, NULL,     'System',                       'सिस्टम',                     1),
 ('school_profile', 18,   'system', 'School / Branch Profile',      'स्कूल / शाखा प्रोफ़ाइल',       1),
 ('sessions',       NULL, 'system', 'Academic Sessions',            'शैक्षणिक सत्र',               2),
 ('roles',          21,   'system', 'Roles & Permissions',          'रोल और अनुमतियाँ',            3),
 ('users',          21,   'system', 'Users',                        'यूज़र',                       4),
 ('activity_log',   21,   'system', 'Activity Log',                 'गतिविधि लॉग',                5),
 ('settings',       NULL, 'system', 'General Settings',             'सामान्य सेटिंग',              6),
 ('forms',          NULL, 'system', 'Form Builder',                 'फ़ॉर्म बिल्डर',                7),
 ('duplicates',     NULL, 'system', 'Duplicate Data Permission',    'डुप्लीकेट डेटा की अनुमति',     7),
 ('masters',        NULL, 'system', 'Masters',                      'मास्टर',                      7),
 ('backup',         10,   'system', 'Data Backup & Restore',        'डेटा बैकअप और रिस्टोर',        8),
 -- Agreement modules
 ('academics',       1,  NULL, 'Academic / Learning Management',          'शैक्षणिक / लर्निंग प्रबंधन',        10),
 ('attendance',      2,  NULL, 'Attendance Management',                   'उपस्थिति प्रबंधन',                 11),
 ('bulk_import',     3,  NULL, 'Bulk Import of Existing Students',        'पुराने छात्रों का बल्क इम्पोर्ट',     12),
 ('calendar',        4,  NULL, 'Calendar Management',                     'कैलेंडर प्रबंधन',                  13),
 ('certificates',    5,  NULL, 'Certificate Generation',                  'प्रमाणपत्र निर्माण',               14),
 ('lesson_tracking', 6,  NULL, 'Lesson, Notes & Topic Tracking',          'पाठ, नोट्स और टॉपिक ट्रैकिंग',      15),
 ('complaints',      7,  NULL, 'Complaints, Feedback & Grievance',        'शिकायत, सुझाव और समाधान',          16),
 ('fees',            8,  NULL, 'Accounts & Fee Management',               'लेखा और फ़ीस प्रबंधन',              17),
 ('students',        9,  NULL, 'Student Management (Enquiry, Admission)', 'छात्र प्रबंधन (पूछताछ, प्रवेश)',      18),
 ('exams',           11, NULL, 'Examination Management',                  'परीक्षा प्रबंधन',                  19),
 ('gate_pass',       12, NULL, 'Gate Pass Management',                    'गेट पास प्रबंधन',                  20),
 ('postal',          13, NULL, 'Postal Dispatch & Receipt',               'डाक प्रेषण और प्राप्ति',             21),
 ('leave',           14, NULL, 'Leave Management',                        'अवकाश प्रबंधन',                    22),
 ('library',         15, NULL, 'Library Management',                      'पुस्तकालय प्रबंधन',                23),
 ('messaging',       16, NULL, 'Messaging & WhatsApp',                    'मैसेजिंग और व्हाट्सऐप',             24),
 ('mobile_app',      17, NULL, 'Mobile Application',                      'मोबाइल ऐप',                       25),
 ('news_events',     19, NULL, 'News & Events',                           'समाचार और कार्यक्रम',               26),
 ('payroll',         20, NULL, 'Payroll & HR',                            'वेतन और HR',                       27),
 ('registers',       22, NULL, 'School Administration & Registers',       'स्कूल प्रशासन और रजिस्टर',          28),
 ('bell',            23, NULL, 'School Bell Management',                  'स्कूल घंटी प्रबंधन',                29),
 ('inventory',       24, NULL, 'Stock, Store & Inventory',                'स्टॉक, स्टोर और इन्वेंटरी',          30),
 ('website',         25, NULL, 'School Website',                          'स्कूल वेबसाइट',                    31),
 ('behaviour',       26, NULL, 'Behaviour, Grooming & Discipline',        'व्यवहार, ग्रूमिंग और अनुशासन',        32),
 ('promotion',       27, NULL, 'Promotion & Demotion',                    'प्रमोशन और डिमोशन',                33),
 ('sr_tc',           28, NULL, 'SR Record & TC',                          'SR रिकॉर्ड और TC',                  34),
 ('timetable',       29, NULL, 'Timetable & Schedule',                    'समय-सारणी',                       35),
 ('transport',       30, NULL, 'Transport Management',                    'परिवहन प्रबंधन',                   36),
 ('board_exam',      31, NULL, 'UP Board & Practical Exams',              'यूपी बोर्ड और प्रैक्टिकल परीक्षा',    37),
 ('board_prereg',    32, NULL, 'UP Board Pre-Registration',               'यूपी बोर्ड प्री-रजिस्ट्रेशन',         38),
 ('visitors',        33, NULL, 'Visitor Register',                        'आगंतुक रजिस्टर',                   39),
 ('fee_followup',    35, NULL, 'Fee Due Follow-up & Collection',          'बकाया फ़ीस फ़ॉलो-अप और वसूली',       40),
 ('communication',   36, NULL, 'Central Communication & Calls',           'केंद्रीय संचार और कॉल',              41)
ON CONFLICT (code) DO UPDATE SET module_no=EXCLUDED.module_no, parent_code=EXCLUDED.parent_code,
  name_en=EXCLUDED.name_en, name_hi=EXCLUDED.name_hi, sort_order=EXCLUDED.sort_order;

-- Permissions: standard actions for every leaf module ...
WITH std(action_code) AS (VALUES ('view'),('add'),('edit'),('delete'),('print'),('export'),('import'))
INSERT INTO permission (module_code, action_code)
SELECT m.code, s.action_code
FROM app_module m CROSS JOIN std s
WHERE m.code NOT IN ('system','school_profile','settings','activity_log','backup','mobile_app','forms','duplicates')
ON CONFLICT DO NOTHING;

-- ... special action sets
INSERT INTO permission (module_code, action_code) VALUES
 ('school_profile','view'),('school_profile','edit'),
 ('settings','view'),('settings','edit'),
 ('activity_log','view'),('activity_log','export'),('activity_log','print'),
 ('backup','view'),('backup','add'),('backup','import'),
 ('mobile_app','view'),
 ('forms','view'),('forms','add'),('forms','edit'),('forms','delete'),
 ('students','approve'),
 ('duplicates','view'),('duplicates','approve'),
 ('leave','approve'),('gate_pass','approve'),('complaints','approve'),
 ('payroll','approve'),('fees','approve'),('promotion','approve'),('certificates','approve')
ON CONFLICT DO NOTHING;

-- Modules where a permission can be limited to "assigned classes" or "own records"
UPDATE permission SET supports_scope = true
WHERE module_code IN ('students','attendance','academics','lesson_tracking','exams','leave',
                      'complaints','behaviour','timetable','gate_pass','fee_followup','communication',
                      'fees','library','payroll');

-- General settings catalogue (school changes values in software)
INSERT INTO setting_definition (key, group_code, label_en, label_hi, value_type, options, default_value, sort_order) VALUES
 ('general.language',        'general',  'Default language',            'डिफ़ॉल्ट भाषा',                 'select',
    '[{"value":"en","en":"English","hi":"अंग्रेज़ी"},{"value":"hi","en":"Hindi","hi":"हिंदी"}]', '"hi"', 1),
 ('general.date_format',     'general',  'Date format',                 'तारीख का फ़ॉर्मेट',              'select',
    '[{"value":"DD/MM/YYYY","en":"DD/MM/YYYY","hi":"DD/MM/YYYY"},{"value":"DD-MM-YYYY","en":"DD-MM-YYYY","hi":"DD-MM-YYYY"},{"value":"YYYY-MM-DD","en":"YYYY-MM-DD","hi":"YYYY-MM-DD"}]', '"DD/MM/YYYY"', 2),
 ('general.timezone',        'general',  'Time zone',                   'समय क्षेत्र',                   'text',   NULL, '"Asia/Kolkata"', 3),
 ('general.currency_symbol', 'general',  'Currency symbol',             'मुद्रा चिह्न',                   'text',   NULL, '"₹"', 4),
 ('academic.session_start_month','academic','Session starts in month (1-12)','सत्र किस महीने शुरू (1-12)','number', NULL, '4', 1),
 ('academic.week_start_day', 'academic', 'Week starts on',              'सप्ताह किस दिन शुरू',           'select',
    '[{"value":"mon","en":"Monday","hi":"सोमवार"},{"value":"sun","en":"Sunday","hi":"रविवार"}]', '"mon"', 2),
 ('security.password_min_length','security','Minimum password length', 'पासवर्ड की न्यूनतम लंबाई',      'number', NULL, '8', 1),
 ('security.max_failed_logins','security','Wrong attempts before lock', 'कितनी गलत कोशिश पर लॉक',       'number', NULL, '5', 2),
 ('security.lock_minutes',   'security', 'Lock time (minutes)',         'लॉक समय (मिनट)',                'number', NULL, '15', 3),
 ('security.login_valid_hours','security','Stay logged in (hours)',     'लॉगिन कितने घंटे रहे',           'number', NULL, '12', 4),
 ('students.verify_by_other','students', 'Admission must be verified by another user', 'प्रवेश का सत्यापन दूसरा यूज़र करे', 'boolean', NULL, 'true', 1),
 ('students.check_same_person','students', 'Ask when name, father and date of birth are the same', 'नाम, पिता और जन्म तिथि एक जैसी हो तो रोकें', 'boolean', NULL, 'true', 3),
 ('students.create_login',   'students', 'Create student login on verification', 'सत्यापन पर छात्र का लॉगिन बनाएँ', 'boolean', NULL, 'true', 2),
 ('print.show_logo',         'print',    'Show logo on prints',         'प्रिंट पर लोगो दिखाएँ',          'boolean',NULL, 'true', 1),
 ('print.footer_text',       'print',    'Footer text on prints',       'प्रिंट के नीचे का टेक्स्ट',       'text',   NULL, '""', 2)
ON CONFLICT (key) DO UPDATE SET label_en=EXCLUDED.label_en, label_hi=EXCLUDED.label_hi, options=EXCLUDED.options, sort_order=EXCLUDED.sort_order;

-- Which settings can differ per session. All others work immediately, in every session.
UPDATE setting_definition SET session_wise = (group_code NOT IN ('general', 'security', 'students'));
