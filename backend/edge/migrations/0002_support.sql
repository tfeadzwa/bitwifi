CREATE TABLE support_notes (
  subject TEXT PRIMARY KEY,
  cipher TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0)
);
