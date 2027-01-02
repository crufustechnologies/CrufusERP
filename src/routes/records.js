const router = require('express').Router()
const { z } = require('zod')
const { q, tx } = require('../db')
const { E, h } = require('../lib/errors')
const { body, query } = require('../middleware/validate')
const { can, requireOpenSession } = require('../middleware/auth')
const { audit } = require('../lib/audit')
const { today } = require('../lib/forms')

const label = z.string().trim().min(1).max(100)
const definition = z.object({
  title: label,
  fields: z.array(label).min(1).max(20).refine(fields => new Set(fields).size === fields.length)
})
const kind = z.enum(['custom','diary','marksheet','tc'])
const entry = z.object({
  kind,
  register: z.coerce.number().int().positive().nullable(),
  student: z.coerce.number().int().positive().nullable(),
  item: z.string().trim().max(100),
  recipient: z.string().trim().max(100),
  date: z.string().date(),
  answers: z.array(z.string().trim().min(1).max(500)).max(20)
})

// Registers contain school-wide records, including free text without a class assignment.
function schoolWide(action) {
  return [can('registers', action), (req,res,next) =>
    req.scope === 'all' && req.ctx.schoolId && req.ctx.sessionId ? next() : next(E.forbidden('School-wide register access required'))]
}

router.get('/registers', schoolWide('view'), h(async (req,res) => {
  const result = await q('SELECT id,title,fields FROM school_register WHERE school_id=$1 ORDER BY title',[req.ctx.schoolId])
  res.json(result.rows)
}))

router.post('/registers', schoolWide('add'), requireOpenSession, body(definition), h(async (req,res) => {
  const {title,fields} = req.body
  const result = await tx(async db => {
    const {rows:[row]} = await db.query(
      'INSERT INTO school_register(school_id,title,fields) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
      [req.ctx.schoolId,title,fields])
    if (!row) throw E.bad('That register already exists')
    await audit(db,req,{action:'create',entity:'school_register',entityId:row.id,summary:'Created register '+title})
    return row
  })
  res.json(result)
}))

router.post('/register-entries', schoolWide('add'), requireOpenSession, body(entry), h(async (req,res) => {
  const b = req.body
  const {schoolId,sessionId,userId,perms} = req.ctx
  if (b.date > today()) throw E.bad('Choose today or an earlier date')
  await tx(async db => {
    let tcId = null
    if (b.kind === 'custom') {
      const {rows:[book]} = await db.query('SELECT fields FROM school_register WHERE school_id=$1 AND id=$2',[schoolId,b.register])
      if (!book || book.fields.length !== b.answers.length || b.student || b.item || b.recipient) throw E.bad('Check register fields')
    } else {
      if (b.answers.length || !b.recipient || !b.item || b.register) throw E.bad('Enter recipient and item')
      if (b.kind === 'tc') {
        if (perms.get('sr_tc.view') !== 'all') throw E.forbidden('TC access required')
        const {rows:[tc]} = await db.query(
          `SELECT t.id FROM tc_record t JOIN student st ON st.id=t.student_id AND st.school_id=t.school_id
           WHERE t.school_id=$1 AND t.student_id=$2 AND t.tc_no=$3 AND t.cancelled_at IS NULL
           AND t.issue_date <= $4 AND NOT st.is_deleted FOR UPDATE OF t`,[schoolId,b.student,b.item,b.date])
        if (!tc) throw E.bad('Check the issued TC number, student and collection date')
        tcId = tc.id
      } else {
        if (perms.get('students.view') !== 'all') throw E.forbidden('Student access required')
        const result = await db.query(
          `SELECT st.id FROM student st JOIN student_enrollment e ON e.student_id=st.id
           WHERE st.school_id=$1 AND e.session_id=$2 AND st.id=$3 AND NOT st.is_deleted`,[schoolId,sessionId,b.student])
        if (!result.rowCount) throw E.bad('Choose a student enrolled this year')
      }
    }
    const {rows:[row]} = await db.query(
      `INSERT INTO register_entry(school_id,session_id,created_by,kind,register_id,student_id,tc_id,item,recipient,recorded_on,answers)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`,
      [schoolId,sessionId,userId,b.kind,b.register,b.student,tcId,b.item,b.recipient,b.date,JSON.stringify(b.answers)])
    if (!row) throw E.bad('TC collection already recorded')
    await audit(db,req,{action:'create',entity:'register_entry',entityId:row.id,summary:'Recorded '+b.kind+' entry'})
  })
  res.json({ok:true})
}))

router.get('/register-entries', schoolWide('view'), query(z.object({
  kind, register:z.coerce.number().int().positive().optional(),
  from:z.string().date().optional(), to:z.string().date().optional(),
  page:z.coerce.number().int().positive().default(1)
})), h(async (req,res) => {
  const {schoolId,sessionId,perms} = req.ctx
  const f = req.q
  const permission = f.kind === 'tc' ? 'sr_tc.view' : 'students.view'
  if (f.kind !== 'custom' && perms.get(permission) !== 'all') throw E.forbidden('School-wide access required')
  const params = [schoolId,sessionId,f.kind,f.register || null,f.from || null,f.to || null]
  const source = `FROM register_entry r LEFT JOIN student st ON st.id=r.student_id AND st.school_id=r.school_id
    LEFT JOIN tc_record t ON t.id=r.tc_id JOIN app_user u ON u.id=r.created_by
    WHERE r.school_id=$1 AND r.session_id=$2 AND r.kind=$3 AND r.register_id IS NOT DISTINCT FROM $4::bigint
    AND ($5::date IS NULL OR r.recorded_on >= $5) AND ($6::date IS NULL OR r.recorded_on <= $6)`
  const {rows:[{total}]} = await q('SELECT count(*)::int AS total '+source,params)
  const {rows} = await q(`SELECT r.recorded_on::text AS day,r.item,r.recipient,r.answers,st.name_en,st.student_code,
    t.cancelled_at,u.full_name AS recorder ${source}
    ORDER BY r.recorded_on DESC,r.id DESC LIMIT 30 OFFSET $7`,[...params,(f.page-1)*30])
  res.json({rows,total,page:f.page,limit:30})
}))
module.exports = router

