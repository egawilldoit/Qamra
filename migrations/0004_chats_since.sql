-- Chats without a read position count as read up to this moment, so old answers are not marked new.
INSERT INTO read_positions (feed, seq) VALUES ('chats', unixepoch() * 1000)
  ON CONFLICT (feed) DO NOTHING;
