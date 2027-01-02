const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const C = require('../lib/certificates');
const S = require('../lib/students');
const F = require('../lib/forms');
const M = require('../lib/masters');
const { nextNumber } = require('../lib/numbering');
const { toExcel, sendExcel } = require('../lib/excel');
const { page, schoolHead, sendTable, dmy } = require('../lib/print');

// Historical imports supply their original number and dates.
async function issueTc(db, req, s, b) {
  const { schoolId, sessionId, userId } = req.ctx;
  const issue = b.issue_date || F.today(), leaving = b.leaving_date || issue;
  if (leaving > issue || issue > F.today()) throw E.bad('Check leaving and issue dates');
  if (s.admission_date && leaving < s.admission_date) throw E.bad('Leaving date precedes admission');
  const scope = M.scopeOfReq(req);
  const reason = b.reason_id && await M.mustItem(db, scope, 'tc_reason', b.reason_id);
  const conduct = b.conduct_id && await M.mustItem(db, scope, 'conduct', b.conduct_id);
  const no = b.tc_no || await nextNumber(db, schoolId, sessionId, 'tc_no');
  const template = await C.getTemplate(db, schoolId, 'tc');
  const data = await C.placeholders(db, req, s, {
    certificate_no: no, issue_date: dmy(issue), leaving_date: dmy(leaving),
    reason: reason?.name_en || '', conduct: conduct?.name_en || '', remarks: b.remarks || ''
  });
  const snapshot = { ...data, priorReason: s.status_reason, priorDate: s.status_on };
  const { rows: [record] } = await db.query(
    `INSERT INTO tc_record (school_id,session_id,student_id,tc_no,issue_date,leaving_date,
      reason_id,conduct_id,remarks,previous_status,snapshot,body_html,issued_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING id,tc_no,issue_date,leaving_date,student_id`,
    [schoolId, sessionId, s.id, no, issue, leaving, b.reason_id, b.conduct_id, b.remarks,
      s.status_code, snapshot, C.fill(template.body_html, data), userId]);
  await db.query("UPDATE student_enrollment SET outcome='left' WHERE student_id=$1 AND session_id=$2 AND outcome IS NULL", [s.id, sessionId]);
  await S.setStatus(db, req, s, 'left', reason?.name_en || 'TC issued', leaving);
  await audit(db, req, { action: 'create', entity: 'tc_record', entityId: record.id, summary: `TC ${no} issued to ${s.name_en} (SR ${s.sr_no})` });
  return record;
}

const id = z.number().int().positive();
const date = z.string().refine(F.validDate, 'Use YYYY-MM-DD').optional();
const issueBody = z.object({ student_id: id, reason_id: id, conduct_id: id.optional(),
  issue_date: date, leaving_date: date, remarks: z.string().trim().max(500).optional() });
router.post('/tc', can('sr_tc', 'add'), requireOpenSession, body(issueBody), h(async (req, res) => {
  const result = await tx(async db => {
    const s = await S.getStudent(db, req, req.body.student_id, { lock: true });
    if (!s.verified_at || !s.sr_no || !['active','suspended','dropout','passed_out'].includes(s.status_code)) throw E.conflict('Verified SR record without a live TC required');
    if (s.enrollment?.session_id !== req.ctx.sessionId || (s.enrollment.outcome && s.enrollment.outcome !== 'passed_out')) throw E.conflict('Select the last enrolled session');
    const { rows: [due] } = await db.query('SELECT amount::float AS amount FROM student_opening_due WHERE student_id=$1 AND amount>0', [s.id]);
    if (due) throw E.conflict(`Outstanding dues ₹${due.amount}`, due);
    return issueTc(db, req, s, req.body);
  });
  res.status(201).json(result);
}));

router.post('/tc/:id/cancel', can('sr_tc','delete'), requireOpenSession, idParam,
  body(z.object({ reason: z.string().trim().min(3).max(300) })), h(async (req,res) => {
    await tx(async db => {
      const { schoolId, sessionId, userId } = req.ctx;
      const { rows: [t] } = await db.query('SELECT * FROM tc_record WHERE id=$1 AND school_id=$2 AND cancelled_at IS NULL FOR UPDATE', [req.id, schoolId]);
      if (!t) throw E.notFound('No live TC found');
      if (t.session_id !== sessionId) throw E.conflict('Select the issuing session');
      const s = await S.getStudent(db, req, t.student_id, { lock: true });
      if (s.status_code !== 'left') throw E.conflict('Student status has changed');
      if (['active','suspended'].includes(t.previous_status)) await S.noTwin(db, req, S.valuesOf(s), s.id);
      await db.query('UPDATE tc_record SET cancelled_at=now(), cancelled_by=$2, cancel_reason=$3 WHERE id=$1', [t.id,userId,req.body.reason]);
      await db.query("UPDATE student_enrollment SET outcome=NULL WHERE student_id=$1 AND session_id=$2 AND outcome='left'", [s.id,sessionId]);
      await S.setStatus(db, req, s, t.previous_status, t.snapshot.priorReason, t.snapshot.priorDate);
      await audit(db, req, { action:'delete', entity:'tc_record', entityId:t.id, summary:`TC ${t.tc_no} cancelled: ${req.body.reason}` });
    });
    res.json({ok:true});
  }));

const enrollment = `LEFT JOIN LATERAL (SELECT x.* FROM student_enrollment x JOIN academic_session a ON a.id=x.session_id
  WHERE x.student_id=st.id ORDER BY (x.session_id=$2) DESC,a.start_date DESC LIMIT 1) e ON true`;
router.get('/tc/:id/print', can('sr_tc','print'), idParam, h(async (req,res) => {
  const p = [req.ctx.schoolId,req.ctx.sessionId,req.id];
  const { rows:[t] } = await q(`UPDATE tc_record t SET print_count=print_count+1 FROM student st ${enrollment}
    WHERE t.student_id=st.id AND st.school_id=$1 AND t.school_id=$1 AND t.id=$3 AND t.cancelled_at IS NULL
    AND ${S.scopeSql(req,p)} RETURNING t.tc_no,t.body_html,t.print_count`,p);
  if (!t) throw E.notFound('TC missing or cancelled');
  res.type('html').send(page(await schoolHead(req), 'TC '+t.tc_no, (t.print_count>1 ? '<b>DUPLICATE COPY</b>' : '') + t.body_html));
}));

const filters = query(z.object({ q:z.string().trim().max(120).optional(), page:z.coerce.number().int().positive().default(1), limit:z.coerce.number().int().min(1).max(200).default(50) }));
async function register(req, history=false, report=false) {
  const { page, limit, q:term } = req.q;
  const p = [req.ctx.schoolId,req.ctx.sessionId,term ? '%'+term+'%' : null];
  const from = `FROM student st ${enrollment}
    ${history ? 'JOIN' : 'LEFT JOIN'} tc_record t ON t.student_id=st.id AND t.school_id=st.school_id ${history ? '' : 'AND t.cancelled_at IS NULL'}
    WHERE st.school_id=$1 AND NOT st.is_deleted AND st.verified_at IS NOT NULL AND st.sr_no IS NOT NULL AND ${S.scopeSql(req,p)}
    AND ($3::text IS NULL OR st.sr_no ILIKE $3 OR st.name_en ILIKE $3 OR st.name_hi ILIKE $3 OR st.father_name ILIKE $3 OR st.student_code ILIKE $3 OR t.tc_no ILIKE $3)`;
  const {rows:[{total}]} = await q(`SELECT count(*)::int AS total ${from}`,p);
  const order = history ? 't.id DESC' : "substring(st.sr_no from '[0-9]+')::numeric NULLS LAST,st.sr_no,st.id";
  const {rows} = await q(`SELECT ${history ? 't' : 'st'}.id, st.id AS student_id,st.sr_no,st.student_code,st.name_en,st.father_name,st.mother_name,st.dob,st.admission_date,st.status_code,
    t.tc_no,t.issue_date,t.leaving_date,t.cancelled_at,t.cancel_reason,t.print_count,
    (SELECT json_agg(json_build_object('session',a.name,'class_id',x.class_id,'outcome',x.outcome) ORDER BY a.start_date)
      FROM student_enrollment x JOIN academic_session a ON a.id=x.session_id WHERE x.student_id=st.id) AS classes
    ${from} ORDER BY ${order} ${report ? '' : 'LIMIT '+limit+' OFFSET '+((page-1)*limit)}`,p);
  const names = await M.byIds({query:q},M.scopeOfReq(req),rows.flatMap(r => (r.classes || []).map(c=>c.class_id)));
  for (const r of rows) r.classes = (r.classes || []).map(c=>({...c,class:names.get(c.class_id)?.name_en}));
  return {rows,total,page,limit};
}
router.get('/tc',can('sr_tc','view'),filters,h(async(req,res)=>res.json(await register(req,true))));
router.get('/sr-register',can('sr_tc','view'),filters,h(async(req,res)=>res.json(await register(req))));
const columns = ['SR No.','Student','Father','Mother','Birth date','Admission','Class history','Status','TC No.','Issue date'].map(title=>({title}));
const row = r => [r.sr_no,r.name_en,r.father_name,r.mother_name,dmy(r.dob),dmy(r.admission_date),
  r.classes.map(c=>c.session+' '+c.class).join('; '),r.status_code,r.tc_no,dmy(r.issue_date)];
router.get('/sr-register/export',can('sr_tc','export'),filters,h(async(req,res)=>{
  const {rows} = await register(req,false,true);
  await audit({query:q},req,{action:'export',entity:'sr_register',summary:rows.length+' SR records exported'});
  sendExcel(res,'sr_register',await toExcel([{name:'SR Register',columns,rows:rows.map(row)}]));
}));
router.get('/sr-register/print',can('sr_tc','print'),filters,h(async(req,res)=>{
  const {rows} = await register(req,false,true);
  await sendTable(req,res,'Scholar Register',columns,rows.map(row));
}));
module.exports = router;
module.exports.issueTc = issueTc;
