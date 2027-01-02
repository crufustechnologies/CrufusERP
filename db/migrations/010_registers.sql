CREATE TABLE school_register (
 id bigserial PRIMARY KEY,
 school_id bigint NOT NULL REFERENCES school(id),
 title text NOT NULL,
 fields text[] NOT NULL,
 UNIQUE (school_id,id),
 UNIQUE (school_id,title)
);
CREATE TABLE register_entry (
 id bigserial PRIMARY KEY,
 school_id bigint NOT NULL REFERENCES school(id),
 session_id bigint NOT NULL REFERENCES academic_session(id),
 register_id bigint,
 student_id bigint REFERENCES student(id),
 tc_id bigint REFERENCES tc_record(id),
 kind text NOT NULL CHECK (kind IN ('custom','diary','marksheet','tc')),
 item text NOT NULL,
 recipient text NOT NULL,
 recorded_on date NOT NULL,
 answers jsonb NOT NULL,
 created_by bigint NOT NULL REFERENCES app_user(id),
 FOREIGN KEY (school_id,register_id) REFERENCES school_register(school_id,id),
 CHECK ((kind='custom') = (register_id IS NOT NULL)),
 CHECK ((kind='custom') = (student_id IS NULL)),
 CHECK ((kind='tc') = (tc_id IS NOT NULL)),
 UNIQUE(tc_id)
);
CREATE INDEX register_lookup ON register_entry(school_id,session_id,kind,recorded_on);
