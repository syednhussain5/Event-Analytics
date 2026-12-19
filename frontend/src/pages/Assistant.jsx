import ChatPanel from '../components/ChatPanel.jsx';

export default function Assistant() {
  return (
    <div className="page assistant-page">
      <header className="page-head">
        <h1>Copilot</h1>
        <p>Describe a situation in your own words. Copilot checks your data first, then suggests what to do.</p>
      </header>
      <div className="assistant-grid">
        <ChatPanel />
        <aside className="how">
          <h2>What Copilot looks at</h2>
          <ul>
            <li>Views, registrations and conversion for every event</li>
            <li>Health scores and projected registrations</li>
            <li>The ML forecast for the event you ask about</li>
            <li>Which weekdays, times and categories work best for you</li>
            <li>Past participants you can invite again</li>
            <li>Your audience's age groups</li>
          </ul>
          <h2>Try asking</h2>
          <ul className="examples">
            <li>"My hackathon has 3 sign-ups and it's a month away"</li>
            <li>"Our venue cancelled on us for Thursday"</li>
            <li>"Write a WhatsApp message for the AI workshop"</li>
            <li>"Which day should my next workshop be?"</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
