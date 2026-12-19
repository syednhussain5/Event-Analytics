-- EventFlow AI add-on: tables for the AI assistant.
-- Additive only: no existing table is altered.

CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    intent VARCHAR(50),            -- detected situation type
    event_id INTEGER REFERENCES events(id) ON DELETE SET NULL, -- event the answer focused on
    provider VARCHAR(50),          -- 'groq', 'openai', 'ollama', 'gemini', 'playbook'
    latency_ms INTEGER,
    feedback SMALLINT CHECK (feedback IN (-1, 1)),  -- thumbs down / up
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user ON chat_messages(user_id, created_at);
