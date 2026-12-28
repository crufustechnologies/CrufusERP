/** Give the admission form of one school to other schools of the same client. Student data is never touched. */
const { E } = require('./errors');
const { audit } = require('./audit');
const F = require('./forms');

const FIELD = ['label_en', 'label_hi', 'is_required', 'retype', 'validation', 'show_if', 'help_en', 'sort_order', 'is_active', 'class_ids', 'is_unique', 'is_quick'];
const SECTION = ['label_en', 'label_hi', 'if_applicable', 'sort_order', 'is_active', 'class_ids'];
const json = (k, v) => (['validation', 'show_if'].includes(k) && v ? JSON.stringify(v) : v);

/** Own fields of the receiving school stay. Fields that need a list or class existing only in the source school are left out and reported. */
async function copyForm(db, req, orgId, code, fromId, toIds) {
  const { rows: schools } = await db.query('SELECT id, name, code FROM school WHERE organization_id = $1 AND id = ANY($2::bigint[]) ORDER BY id FOR UPDATE', [orgId, [fromId, ...toIds]]);
  const targets = schools.filter((s) => s.id !== fromId && toIds.includes(s.id)), from = schools.find((s) => s.id === fromId);
  if (!from || targets.length !== new Set(toIds.filter((i) => i !== fromId)).size) throw E.notFound('School not found in this group');
  if (!targets.length) throw E.bad('Select at least one other school');
  const read = async (id) => ({ sections: (await db.query('SELECT * FROM form_section WHERE school_id = $1 AND form_code = $2 ORDER BY sort_order, id', [id, code])).rows, fields: (await db.query('SELECT * FROM form_field WHERE school_id = $1 AND form_code = $2 ORDER BY sort_order, id', [id, code])).rows });
  await F.ensureForm(db, { orgId, schoolId: fromId }, code);
  const src = await read(fromId), keyOf = new Map(src.sections.map((s) => [s.id, s.section_key]));
  const { rows: ownClass } = await db.query("SELECT id FROM master_item WHERE type_code = 'class' AND school_id = $1", [fromId]);
  const { rows: ownType } = await db.query('SELECT code FROM master_type WHERE school_id = $1', [fromId]);
  const notShared = new Set(ownClass.map((c) => c.id)), noList = new Set(ownType.map((t) => t.code)), shared = (x) => x.class_ids.filter((c) => !notShared.has(c)), out = [];

  for (const t of targets) {
    await F.ensureForm(db, { orgId, schoolId: t.id }, code);
    const have = await read(t.id), sec = new Map(have.sections.map((s) => [s.section_key, s.id])), left = [], done = new Map();
    for (const s of src.sections) {
      if (s.class_ids.length && !shared(s).length) { left.push({ field: s.label_en, reason: 'ONLY_FOR_CLASS_OF_THAT_SCHOOL' }); continue; }
      const { rows: [n] } = await db.query(`INSERT INTO form_section (school_id, form_code, section_key, ${SECTION.join(', ')}) VALUES ($1,$2,$3,${SECTION.map((_, i) => `$${i + 4}`).join(',')})
        ON CONFLICT (school_id, form_code, section_key) DO UPDATE SET ${SECTION.map((k) => `${k} = EXCLUDED.${k}`).join(', ')} RETURNING id`, [t.id, code, s.section_key, ...SECTION.map((k) => (k === 'class_ids' ? shared(s) : s[k]))]);
      sec.set(s.section_key, n.id);
      await db.query('DELETE FROM form_section_class WHERE section_id = $1', [n.id]);
      await db.query('INSERT INTO form_section_class (section_id, class_id, is_active, label_en, label_hi, sort_order, updated_by) SELECT $1, class_id, is_active, label_en, label_hi, sort_order, $3 FROM form_section_class WHERE section_id = $2 AND class_id <> ALL($4::bigint[])', [n.id, s.id, req.ctx.userId, [...notShared]]);
    }
    const skipped = new Set();
    for (const f of src.fields) {
      const old = have.fields.find((x) => x.field_key === f.field_key), sid = sec.get(keyOf.get(f.section_id));
      const why = noList.has(f.master_type) ? 'LIST_ONLY_IN_THAT_SCHOOL' : old && (old.field_type !== f.field_type || old.master_type !== f.master_type) ? 'DIFFERENT_TYPE' : !sid || (f.class_ids.length && !shared(f).length) ? 'ONLY_FOR_CLASS_OF_THAT_SCHOOL' : null;
      if (why) { skipped.add(f.field_key); left.push({ field: f.label_en, reason: why }); continue; }
      const { rows: [n] } = await db.query(`INSERT INTO form_field (school_id, form_code, field_key, section_id, field_type, master_type, parent_field, formula, formula_of, is_core, ${FIELD.join(', ')}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${FIELD.map((_, i) => `$${i + 11}`).join(',')})
        ON CONFLICT (school_id, form_code, field_key) DO UPDATE SET section_id = EXCLUDED.section_id, ${FIELD.map((k) => `${k} = EXCLUDED.${k}`).join(', ')} RETURNING id`,
        [t.id, code, f.field_key, sid, f.field_type, f.master_type, f.parent_field, f.formula, f.formula_of ? JSON.stringify(f.formula_of) : null, f.is_core, ...FIELD.map((k) => (k === 'class_ids' ? shared(f) : json(k, f[k])))]);
      done.set(f.field_key, n.id);
      await db.query('DELETE FROM form_field_class WHERE field_id = $1', [n.id]);
      await db.query('INSERT INTO form_field_class (field_id, class_id, is_active, is_required, label_en, label_hi, help_en, sort_order, is_quick, updated_by) SELECT $1, class_id, is_active, is_required, label_en, label_hi, help_en, sort_order, is_quick, $3 FROM form_field_class WHERE field_id = $2 AND class_id <> ALL($4::bigint[])', [n.id, f.id, req.ctx.userId, [...notShared]]);
    }
    // "Open if" on a field that could not come along: switch the dependent one off instead of showing it always
    for (const f of src.fields) if (done.has(f.field_key) && f.show_if && skipped.has(f.show_if.field)) { await db.query('UPDATE form_field SET is_active = false WHERE id = $1', [done.get(f.field_key)]); left.push({ field: f.label_en, reason: 'DEPENDS_ON_LEFT_OUT_FIELD' }); }
    const kept = have.fields.filter((x) => !src.fields.some((f) => f.field_key === x.field_key)).map((x) => x.label_en);
    const added = [...done.keys()].filter((k) => !have.fields.some((x) => x.field_key === k)).length;
    await audit(db, req, { schoolId: t.id, organizationId: orgId, action: 'form_copy', entity: 'form', entityId: code, summary: `Admission form taken from ${from.name}`, newData: { from: from.code, added, left_out: left, own_fields_kept: kept } });
    out.push({ school_id: t.id, school_name: t.name, fields: done.size, added, left_out: left, own_fields_kept: kept });
  }
  return { from: from.name, schools: out };
}
module.exports = { copyForm };
