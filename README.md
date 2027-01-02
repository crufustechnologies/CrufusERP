# CRUFUS ERP – Admin panel + API (Step 0 Neev, Step 1 Master Engine, Step 2 Form Builder + Student core)

Node.js + PostgreSQL. School / Branch, Academic Session, Users, **school-controlled Roles & Permissions**, Activity Log, General Settings.

## Main niyam
| Kaun | Kya kar sakta hai |
|---|---|
| **CRUFUS (platform admin)** | Client (group) banana, Group Admin dena, naya school + pehla School Admin, client ki limit, on/off. |
| **Group Admin** (client) | Ek login se apne saare schools: dashboard, har school ka poora admin panel, global settings. Naya school sirf tab jab CRUFUS ne `can_add_schools` on kiya ho, `max_schools` limit tak. |
| **School Admin** (owner role) | Sab kuchh. Yeh role delete / limit nahi hota. School mein kam se kam 1 active School Admin hamesha rahega. |
| **School khud** | Role banana, naam badalna, copy, band karna, delete · har role ko module × action (View/Add/Edit/Delete/Print/Export/Import/Approve) tick karna · scope (Sab / Di gayi class / Sirf apna) · user banana, role dena, personal allow/deny, password reset, block · module on/off · session · settings |
| **Suraksha** | Koi bhi user woh permission aage nahi de sakta jo uske paas khud nahi · apna role / apni permission khud nahi badal sakta · block, reset, role-change turant lagu (dobara login ki zaroorat nahi) |

Developer sirf **catalogue** (kaun-se module aur action hain) badalta hai – `db/seeds/001_catalogue.sql`. Baaki sab school software mein karta hai.

## Chalana
```bash
cp .env.example .env          # DATABASE_URL, JWT_SECRET badliye
npm install
npm run migrate               # tables + catalogue
node scripts/create-platform-admin.js crufus.support 'StrongPass@123' "KC Group Support"
npm start                     # http://localhost:4000
npm test                      # khali test database par 83 end-to-end test
```

## API (sab `/api` ke neeche; login ke baad `Authorization: Bearer <token>`; doosra session dekhne ke liye `X-Session-Id`)
| Kaam | Route | Permission |
|---|---|---|
| Login / refresh / logout | `POST /auth/login` `{username or mobile, password, school_code?}` · `POST /auth/refresh` · `POST /auth/logout` | – |
| Mera data (menu banane ke liye) | `GET /auth/me` → user, school, session, roles, `permissions {"students.view":"assigned"}`, modules | – |
| Password badalna / school badalna | `POST /auth/change-password` · `POST /auth/switch-school` | – |
| School list / status | `POST /platform/schools` (purana pata, `/institutes` jaisa hi) · `GET /platform/schools` · `PUT /platform/schools/:id/status` | platform admin |
| **All Institutes (dashboard)** | `GET /institutes?q=&organization_id=&status=&page=` → summary + har school ka client, current session, active modules, status, users, last activity, `alerts` | Group Admin / CRUFUS |
| School kholna / wapas aana | `POST /auth/switch-school` · `POST /auth/leave-school` | – / Group Admin, CRUFUS |
| Naya institute (copy ke saath bhi) | `POST /institutes` `{organization_id, school, session, admin?, copy_from?: {school_id, roles, modules, settings}}` | CRUFUS; Group Admin jab `can_add_schools` on ho |
| Client / group | `GET/POST /organizations` · `PUT /organizations/:id` (limit aur status sirf CRUFUS) · `GET /organizations/:id/activity` | Group Admin / CRUFUS |
| Group Admin | `GET/POST /organizations/:id/admins` · `DELETE /organizations/:id/admins/:userId` · `POST .../:userId/reset-password` | Group Admin / CRUFUS |
| Purana school client ke neeche | `PUT /platform/schools/:id/organization` | platform admin |
| Global settings | `GET /organizations/:id/settings` · `POST .../preview · publish · restore/preview · restore` · `GET .../versions` | Group Admin / CRUFUS |
| School settings ka itihaas | `POST /settings/preview · publish · restore/preview · restore` · `GET /settings/versions` | settings.view / edit |
| Group ke user ko is school mein jodna | `POST /users/link` `{username or mobile, role_ids}` | users.add |
| School profile | `GET/PUT /school` | school_profile.view / edit |
| Module on/off | `GET/PUT /school/modules` | school_profile.view / edit |
| Session | `GET/POST /sessions` · `PUT /sessions/:id` · `POST /sessions/:id/set-current · lock · unlock` · `DELETE` | sessions.* |
| Permission matrix | `GET /permissions/catalogue` | roles.view or users.view |
| Roles | `GET/POST /roles` · `GET/PUT/DELETE /roles/:id` · `PUT /roles/:id/permissions` | roles.* |
| Users | `GET/POST /users` · `GET/PUT/DELETE /users/:id` · `PUT /users/:id/roles` · `PUT /users/:id/overrides` · `POST /users/:id/reset-password · block · unblock` · `GET /users/:id/effective-permissions` | users.* |
| Settings | `GET/PUT /settings` | settings.view / edit |
| Activity log | `GET /activity` · `GET /activity/export` (CSV) | activity_log.view / export |

## Admin panel (`public/`)
`npm start` ke baad browser mein **http://localhost:4000** kholein. Wahi Node.js server panel bhi deta hai: alag project, build ya Next.js nahi chahiye. Plain JavaScript modules, font bhi apne server se.

| Screen | Kaun |
|---|---|
| Login, pehli baar password, Hindi / English | sab |
| All institutes, institute jodna (copy ke saath), Manage admins, Clients / Group Admin, Global settings, Common masters | CRUFUS, Group Admin |
| Users, Roles aur permission matrix, khaas anumati, teacher ki class, Activity log | Module 21 |
| Enquiry, Admission form (class ke hisaab se), form setup, verify, documents, student list, print, Excel | Module 9 |
| Import old students (format → jaanch → import), SR se khojna | Module 3 |
| Masters, Sessions, Number formats, School profile, Module on/off, Settings (preview, publish, restore) | School Admin |

- TC, SR register, Promotion aur Certificate ki API taiyar hai, **screen abhi nahi bani**.
- Nayi screen: `public/js/` mein file banakar `app.js` ke `ROUTES` mein ek line. Text hamesha `el()` se dikhayein, `innerHTML` kabhi nahi (test ise rokta hai). Har label `L('English', 'हिंदी')`.
- **Design system:** rang, spacing, radius sirf `public/app.css` ke tokens (`--accent`, `--surface`, `--s4` ...) se; screen ke andar rang na likhein. Light aur dark dono wahin se chalte hain.
- **Taiyar hisse (`ui.js`):** `head`, `btn`, `menu` (More), `table` (phone par apne aap card), `empty`, `stamp`, `facts`, `stat`, `form` / `formModal` (inline jaanch), `ask` (pakka karna), `toast`, `tip`. Icon: `ic('printer', L('Print', 'प्रिंट'))`, shapes `icons.js` mein (Lucide).
- **Frame:** `shell.js` (menu, upar ki patti, breadcrumb), `login.js`, `home.js` (dashboard), `charts.js`, `help.js` (Ctrl+K khoj aur "Is page par kya karein?"), `terms.js` (kathin shabdon ka matlab: yahan jodte hi har label par "?" aata hai).
- `ROUTES` ki line: `[pata, menu group, naam, kaun dekhe, screen, icon, ek line ka vivaran]`.
- Live par HTTPS zaroori hai (password aur Aadhaar). `.env` mein naya lamba `JWT_SECRET` rakhein.
- Ek browser ke sab tab ek hi school mein rehte hain, taaki galat school mein kaam na ho.

## Ek user ko kai schools ka School Admin banana
**Screen ka kram:** All Institutes → Manage Admins → user chunein → schools par tick → jaanch (review) → Assign School Admin → result.

| Kadam | API |
|---|---|
| User khojna (sirf isi group ka active staff) | `GET /organizations/:id/users?q=ravi&page=1&limit=20` |
| Schools ki list | `GET /institutes?organization_id=7&status=active` (pehle se thi) |
| Assign | `POST /organizations/:id/school-admin-assignments` |

User ki list mein har school ke saath `is_school_admin` aur `membership_active` aata hai: pehle se admin wale par "Already admin" dikhayein, `membership_active: false` wale par tick band rakhein.
Review ke liye alag API nahi chahiye; screen chune hue user aur schools dikhaye. Asli jaanch server assign ke waqt karta hai.

```json
// GET /api/organizations/7/users?q=ravi  -> 200
{ "total": 1, "page": 1, "limit": 20, "rows": [ { "id": 42, "username": "ravi", "full_name": "Ravi Kumar", "mobile": "9876543210", "is_group_admin": false,
  "schools": [ { "school_id": 101, "code": "SCHA", "name": "School A", "membership_active": true, "is_school_admin": false } ] } ] }

// POST /api/organizations/7/school-admin-assignments
{ "user_id": 42, "school_ids": [101, 102] }

// 200 (dobara bhejne par bhi 200; pehle se admin wale already_assigned mein)
{ "user": { "id": 42, "username": "ravi", "full_name": "Ravi Kumar" },
  "assigned": [ { "school_id": 102, "code": "SCHB", "name": "School B" } ],
  "already_assigned": [ { "school_id": 101, "code": "SCHA", "name": "School A" } ] }

// 409: ek bhi school galat to kisi mein kuchh nahi badla
{ "error": { "code": "CONFLICT", "message": "Nothing was assigned. Some selected schools cannot be used.",
  "details": { "schools": [ { "school_id": 103, "school_name": "School C", "reason": "SCHOOL_INACTIVE" } ] } } }
```
| Status | Kab |
|---|---|
| 400 | `school_ids` khaali / galat data / 200 se zyada |
| 401 / 403 | login nahi / Group Admin nahi (School Admin bhi nahi kar sakta) |
| 404 | doosre group ka organization, user ya school (`SCHOOL_NOT_IN_GROUP`). Doosre group ka user "hai hi nahi" jaisa hi dikhta hai. |
| 409 | `SCHOOL_INACTIVE`, `MEMBERSHIP_INACTIVE` (user ko us school se hataya gaya tha; pehle `/users/link` se jodein), `USER_BLOCKED`, `OWNER_ROLE_MISSING` |
| 409 `TRY_AGAIN` | do log ek saath save kar rahe the; dobara bhejein |

- Purana login, password aur purane role waise hi rehte hain. Group Admin ka haq nahi milta. Dobara login zaroori nahi: `GET /auth/me` mein naye schools aate hain, `POST /auth/switch-school` se khulte hain.
- Poora kaam aur uska activity log ek transaction mein. Har naye school ki ek entry: `school_admin_assign` (kisne, kise, kis school mein, kab) → `GET /organizations/:id/activity`.
- CRUFUS (platform admin) bhi yeh route chala sakta hai, baaki `/organizations/:id` routes ki tarah.

## Step 1: Master Engine
Har simple list ek hi engine se: **system ki taiyar list → client (group) ke badlav → school ke badlav.** Ek school ka badlav doosre ko nahi chhuta. 80 list, 520 item Hindi + English mein taiyar.

`/masters/...` school ke liye (permission `masters.*`), wahi routes `/organizations/:id/masters/...` poore group ke liye.

| Kaam | Route |
|---|---|
| Saare master / apna naya master / hatana | `GET /masters` · `POST /masters` · `DELETE /masters/:type` |
| Drop-down (sirf Applicable) | `GET /masters/:type/options?class_id=&parent_id=` |
| List, search / Add / Edit / Delete | `GET, POST /masters/:type/items` · `PUT, DELETE /masters/:type/items/:id` |
| Applicable / Default | `PUT .../items/:id` `{is_active}` / `{is_default}` |
| Sequence / upar wali list par wapas | `PUT /masters/:type/order` · `POST .../items/:id/reset` |
| Gaon → Post, Block, Tehsil, Zila, Rajya, PIN | `GET /masters/village/items/:id/path` |
| Excel / Print | `GET .../export · template · print` · `POST .../import?dry_run=true` (field `file`) |

Use ho chuka item delete nahi hota (409 + kahan use hai). Import mein ek row galat to kuchh save nahi hota.
Naya master type: `db/seeds/002_masters.sql`. Naye module mein kisi master ko use karein to `usage()` (`src/lib/masters.js`) mein uski jaanch zaroor jodein.

## Step 2: Form Builder aur Student core
| Kaam | Route | Permission |
|---|---|---|
| Form (class ke hisaab se) / builder | `GET /forms/admission?class_id=` · `POST /forms/admission/sections · fields` · `PUT /forms/sections/:id · fields/:id` · `DELETE /forms/fields/:id` | forms.* |
| Number format (Student ID, SR, TC, enquiry, certificate) | `GET /number-series` · `PUT /number-series/:code` `{format, reset_yearly, next_no}` | settings.* |
| Enquiry | `GET/POST /enquiries` · `GET/PUT /enquiries/:id` · `POST .../follow-ups` · `GET /enquiries/export` | students.* |
| Number pehle se hai? | `GET /students/lookup?aadhaar=` (ya udise_pen, apaar, sr_no, student_code) | students.add / edit |
| Admission | `POST /students` `{class_id, section_id, subject_group_id, subject_ids, values:{...}, enquiry_id?}` | students.add |
| Verify / reject / status / login | `POST /students/:id/verify · reject · status` · `POST /students/logins` | students.approve |
| List, ginti, Excel, print | `GET /students?class_id=&filters={"category":12}&columns=category` · `/export` · `/print` | students.view / export / print |
| Ek student | `GET/PUT/DELETE /students/:id` · `GET .../print` · `POST/GET/DELETE .../documents` | students.* |
| Teacher ki class (scope "assigned") | `GET/PUT /users/:id/classes` | users.* |
| Purane students (SR, TC, purana bakaya) | `GET /student-import/template` · `POST /student-import?dry_run=true` · `GET /student-import/batches` | bulk_import.* |
| SR register / TC | `GET /sr-register (/export, /print)` · `GET/POST /tc` · `GET /tc/:id/print` · `POST /tc/:id/cancel` | sr_tc.* |
| Promotion / undo / class badalna | `POST /promotions/preview` · `GET/POST /promotions` · `POST /promotions/:id/undo` · `POST /students/:id/change-class` | promotion.* |
| Certificate | `GET /certificate-templates` · `PUT/DELETE /certificate-templates/:code` · `POST /certificates (/preview)` · `GET /certificates (/:id/print)` | certificates.* |

- **Quick admission:** `POST /students` `{quick: true, class_id, values, fee?}`. Sirf `is_quick` wali field (school aur class-wise chunta hai). Turant `admission_no`, aur `fee` ho to usi transaction mein rasid. `form_level = 'basic'`; poora form `PUT /students/:id` se. `verify` tab tak 400 deta hai jab tak zaroori field ya zaroori document baaki hai, isliye SR No. nahi banta. Adhure: `GET /students?status=incomplete`.
- **Rasid:** `POST /students/:id/receipts`, `GET /receipts (/export, /:id/print)`, `POST /receipts/:id/cancel`, `GET/PUT /admission-fees`. `request_key` (uuid) ek button = ek rasid. Module 8 (Fees) isi `fee_receipt` table par banega.
- **Duplicate data:** `form_field.is_unique` (kisi bhi text/number/mobile/email/aadhaar field par) + ek jaisa naam-pita-janm tithi (setting `students.check_same_person`). Mile to 409 `DUPLICATE_DATA`. `duplicates.approve` wala `duplicate_reason` dekar save kar sakta hai; baaki `POST /duplicate-requests` `{kind: admission | student_edit | enquiry, payload, reason}` bhejte hain. `POST /duplicate-requests/:id/approve` par hi form save hota hai (bharne wale ke naam se). Naya form banayein to `KIND` mein ek line jodein. Excel import mein duplicate ab bhi galti hai.
- **Document size:** `document_type` master ke `min_kb`, `max_kb` (20 MB tak), `required`. Badi photo `sharp` se apne aap chhoti; **PDF ke liye server par `apt install ghostscript`** (ya `.env` mein `GS_PATH`), nahi to badi PDF par saaf message aata hai.
- **Student grid:** `GET /students?columns=religion,age&is_new=true&ids=1,2,3` → har row mein `display`. Panel mein column chunna, har column ke neeche khoj, Mark/Unmark (print, Excel, login).
- **Apne aap:** pickup point → route aur KM (stop master se); Class 10/12 ke ank → Result (33% se Pass/Fail; clerk Compartment aadi chun sakta hai); Regulation "Yes" par hi vishay sankhya.
- **Status ke baad ke adhikar:** `GET /student-status-rules`, `PUT /student-status-rules/:status` `{keep, message}`. Sirf Student role ke adhikar mein se.
- **Print:** akshar 14 point.
- **Form class-wise:** `form_field` / `form_section` = school ka saajha form; `form_field_class` / `form_section_class` = sirf us class ka farak (khaali = saajhe jaisa). Padhna hamesha `F.loadForm(db, scope, 'admission', { classId })`.
  - `GET /forms/admission?class_id=9&all=true` (chhupi field bhi) · `PUT /forms/fields/:id/classes`, `PUT /forms/sections/:id/classes` `{class_ids, is_active, is_required, label_en, label_hi, help_en}` (`null` = saajhe jaisa) · `PUT /forms/admission/classes/:classId/order` · `POST /forms/admission/classes/copy` `{from_class_id, to_class_ids}` · `DELETE /forms/admission/classes/:classId`
  - Naam (English), janm tithi, gender aur pravesh tithi hamesha zaroori; baaki sab chhup ya optional ho sakta hai.
- **Form school-wise:** har school ka apna form. Group Admin ek school ka form dusron ko de sakta hai: `POST /organizations/:id/form-copies?dry_run=true` `{from_school_id, to_school_ids}`. Naye institute mein copy: `copy_from.forms`.
- **Admission → verify:** ek user bharta hai, doosra verify karta hai (setting `students.verify_by_other`). Verify par SR No., Active status aur student login banta hai; password sirf usi jawab mein ek baar dikhta hai.
- **Aadhaar:** check digit ki jaanch, ek school mein ek hi baar. Sirf edit / approve permission wale ko poora dikhta hai; activity log mein sirf aakhri 4 ank. Database mein yeh encrypted nahi hai, isliye database aur backup surakshit rakhein.
- **Documents** `UPLOAD_DIR` mein rehte hain: backup mein database ke saath is folder ko bhi rakhein.
- Status "left" sirf TC se aur "passed out" sirf promotion (ya purane data ke import) se aata hai.
- Naya module student ko `src/lib/students.js` ke `getStudent()` se padhe: school aur scope ki jaanch wahin hai.

## Settings kaise chalti hain
**School ki value → client ki global value → system default.** Jis school ne apni value rakhi hai, global update par wahi rehti hai; `overwrite_school_ids` ya `overwrite_all` dene par hi hatti hai.

1. `preview` → kis school / session mein kya badlega, `kept_own_value`, `warnings`, aur `base_version`. Kuchh save nahi hota.
2. `publish` wahi data + `base_version` ke saath. Beech mein kisi aur ne badla ho to 409 → dobara preview.
3. `restore` purane version ko **naye version** ki tarah lagata hai; itihaas kabhi nahi mitta.

- Session chunna: school mein `effective_session_id`, group mein `effective_from` (`effective_options` mein se). Khaali = current session. Band ho chuke session ki value nahi badalti; group change kisi school ke band session ko chhuye to `confirm_closed: true` maangta hai.
- `session_wise = false` (security, language, date format) turant lagta hai. Naya setting jodte waqt seed ke aakhir ka niyam dekhein.
- Module mein hamesha: `await getSetting(req.ctx.schoolId, 'print.show_logo', db, req.ctx.sessionId)`. `school_setting` table seedha mat padhein.

## Naye module (Step 1 se aage) mein permission kaise lagaye
```js
const { can, requireOpenSession } = require('../middleware/auth');
router.post('/students', can('students', 'add'), requireOpenSession, h(async (req, res) => {
  // req.scope = 'all' | 'assigned' | 'own'  -> query isi hisaab se filter kijiye
  // har table mein school_id = req.ctx.schoolId, session_id = req.ctx.sessionId
  // har badlav: await audit(db, req, { action:'create', entity:'student', entityId, newData })
}));
```

## Folder
```
db/migrations/001_foundation.sql   tables (ek baar chalti hai)
db/migrations/002_group_and_setting_versions.sql   client, Group Admin, global settings, versions
db/migrations/003_master_engine.sql                 Step 1
db/migrations/004_forms_and_students.sql           Step 2
db/migrations/005_refresh_grace.sql                do tab / kamzor network par galat logout nahi
db/migrations/006_form_per_class.sql               har class ka alag form
db/migrations/007_quick_admission_duplicates_fees.sql
db/migrations/008_form_gaps.sql
public/                            admin panel
db/seeds/002_masters.sql           taiyar master list (har baar safe)
db/seeds/001_catalogue.sql         modules, actions, permissions, setting list (har baar safe)
src/lib/settings.js                settings engine: getSetting, preview, publish, restore
src/lib/access.js                  ek se zyada school wale user / Group Admin ki suraksha
src/lib/provision.js               naya client, naya school, copy
src/lib/permissions.js             effective permission + escalation guard
src/lib/roleTemplates.js           naye school ke shuruaati roles (school baad mein badal sakta hai)
src/middleware/auth.js             login check, can(), requireOpenSession
src/routes/*.js                    API
src/lib/schoolAdmins.js            ek user -> kai schools ka School Admin
src/lib/masters.js, forms.js, formDefaults.js, numbering.js, students.js, certificates.js, excel.js, print.js
test/*.test.js                     end-to-end test (KHALI test database par; file ka naam-kram zaroori)
```
