/** What the screens send. The same check is used again when a duplicate is sent for permission. */
const { z } = require('zod');
const { feeBody } = require('./fees');
const id = z.number().int().positive(), nid = id.nullable().optional(), date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional();
const placement = { class_id: id, section_id: nid, stream_id: nid, subject_group_id: nid, subject_ids: z.array(id).max(20).optional(), roll_no: z.number().int().positive().max(99999).nullable().optional() };
const values = z.record(z.string(), z.any()), duplicate_reason = z.string().trim().min(3).max(500).optional();
const enquiryFields = z.object({ student_name: z.string().trim().min(2).max(120), father_name: z.string().trim().max(120).nullable().optional(), mobile: z.string().regex(/^[6-9]\d{9}$/, '10 digit mobile'), class_id: nid, source_id: nid, next_follow_up: date, remarks: z.string().trim().max(1000).nullable().optional() });
module.exports = {
  admission: z.object({ ...placement, values, enquiry_id: id.optional(), is_new: z.boolean().default(true), quick: z.boolean().default(false), fee: feeBody.optional(), duplicate_reason }),
  correction: z.object({ ...placement, is_new: z.boolean().optional(), class_id: id.optional(), values: values.default({}), duplicate_reason }),
  enquiryFields, enquiry: enquiryFields.extend({ duplicate_reason }),
};
