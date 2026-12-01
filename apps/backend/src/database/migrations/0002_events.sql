CREATE TABLE events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, source TEXT NOT NULL,
 stream TEXT NOT NULL, kind TEXT NOT NULL, received TEXT NOT NULL, envelope TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processed','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, failure TEXT, result TEXT
);
CREATE INDEX event_work ON events(status,seq);
CREATE INDEX event_stream ON events(stream,seq);
CREATE INDEX event_kind ON events(kind,seq);
CREATE INDEX event_time ON events(received);
CREATE TABLE event_keys(source TEXT,stream TEXT,external_id TEXT,id TEXT NOT NULL,expires INTEGER NOT NULL,
 PRIMARY KEY(source,stream,external_id)) WITHOUT ROWID;
CREATE INDEX key_expiry ON event_keys(expires);
CREATE TABLE gift_streaks (
 key TEXT PRIMARY KEY, source TEXT NOT NULL, stream TEXT NOT NULL, total INTEGER NOT NULL,
 closed INTEGER NOT NULL, deadline INTEGER NOT NULL, last_id TEXT NOT NULL
);
CREATE INDEX streak_expiry ON gift_streaks(closed,deadline);
CREATE INDEX event_partition ON events(source,stream,seq) WHERE status='pending';
