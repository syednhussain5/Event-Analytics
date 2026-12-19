-- EventFlow AI add-on: store the number-faithfulness check for each answer.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS numbers_checked INTEGER;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS numbers_unverified TEXT; -- comma-separated, empty when all verified
