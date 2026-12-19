// Deterministic "playbook" engine.
// 1) Its findings are passed to the LLM as verified facts (grounding).
// 2) If no LLM is configured or the LLM call fails, its answer is shown directly,
//    so the assistant always works, even fully offline.

const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const pct = (n) => `${n}%`;
const top = (arr) => (arr && arr.length ? arr[0] : null);

function scheduleFacts(ctx) {
  const facts = [];
  const day = top(ctx.byDay);
  const slot = top(ctx.bySlot);
  const lead = ctx.byLeadTime;
  if (day && ctx.byDay.length > 1) {
    const worst = ctx.byDay[ctx.byDay.length - 1];
    facts.push(`${day.key} events average **${day.avgRegistrations}** registrations, vs ${worst.avgRegistrations} on ${worst.key}.`);
  }
  if (slot && ctx.bySlot.length > 1) facts.push(`${slot.key} is your strongest time slot (${slot.avgRegistrations} registrations on average).`);
  if (lead && lead.length > 1) {
    const [a, b] = lead;
    facts.push(`Events ${a.key.toLowerCase()} average ${a.avgRegistrations} registrations vs ${b.avgRegistrations} when ${b.key.toLowerCase()}.`);
  }
  return facts;
}

function lowRegistrations(ctx, e) {
  const b = ctx.baselines;
  const diagnosis = [];
  const actions = [];
  const track = [];

  if (!e) {
    return {
      diagnosis: ['You have no upcoming events right now, so there is nothing at risk.'],
      actions: ['Create your next event at least 3 weeks ahead so it has time to build registrations.', ...scheduleFacts(ctx).map((f) => `Use your data when choosing the slot: ${f}`)],
      track: ['Registrations per day in the first week after publishing'],
    };
  }

  const reachWeak = e.views < b.avgViews * 0.6;
  const convWeak = e.views >= 10 && e.conversionRate < Math.max(b.avgConversion, 5) * 0.7;
  diagnosis.push(`**${e.title}** (${fmtDate(e.start_date)}, ${e.daysLeft} day(s) left) has **${e.registrations}** registrations from **${e.views}** views. At the current pace it should reach about **${e.projectedRegistrations}**, against your usual **${e.target}**. Health score: ${e.score}/100.`);
  if (ctx.forecast && ctx.forecast.predicted_final !== undefined) {
    diagnosis.push(`The ML forecast predicts **${ctx.forecast.predicted_final}** final registrations (range ${ctx.forecast.interval.low}-${ctx.forecast.interval.high}).`);
  }

  if (reachWeak) {
    diagnosis.push(`The main problem is **reach**: ${e.views} views vs your average of ${b.avgViews}. Not enough people are seeing it.`);
    if (ctx.reachablePastParticipants > 0) actions.push(`Invite your **${ctx.reachablePastParticipants}** past ${e.category || ''} participants who haven't registered yet. They already know you, so they are the cheapest registrations you can get.`);
    actions.push('Ask speakers, partners and volunteers to share the event link in their own networks. Give them ready-to-post text and a poster.');
    actions.push('Post in the 2-3 communities where your audience already is (college/club groups, LinkedIn, WhatsApp or Telegram communities) rather than many channels at once.');
  } else if (convWeak) {
    diagnosis.push(`The main problem is **conversion**: people find it (${e.views} views) but only ${pct(e.conversionRate)} register, vs your average ${pct(b.avgConversion)}.`);
    const len = (e.description || '').length;
    actions.push(len < 150
      ? `Rewrite the description. It's only ${len} characters. State who it's for, what they will learn or get, the agenda and the speaker.`
      : 'Put the benefit and the agenda in the first two lines of the description. Most visitors decide before they scroll.');
    actions.push('Keep the registration form short (name, email, age) and put one clear "Register" button near the top.');
    actions.push('Add a reason to act now: limited seats, an early-bird perk, or a certificate for attendees.');
  } else {
    diagnosis.push(`Reach and conversion look normal. The gap is **momentum**: ${e.registrationsPerDay} registration(s) per day isn't enough to reach ${e.target} in ${e.daysLeft} day(s).`);
    actions.push('Run a "bring a friend" push: ask everyone already registered to invite one person.');
    actions.push(`Send a reminder to the ${e.registrations} registered people with a shareable link.`);
  }

  if (e.daysLeft <= 3) actions.unshift('With 3 days or less left, focus on a **last-call** message today and a reminder the day before. Don\'t start new channels now.');
  else if (e.daysLeft > 14) actions.push('You still have time. Plan three pushes: announcement now, a reminder one week before, and a last call the day before.');

  const day = top(ctx.byDay);
  const eventDay = new Date(e.start_date).toLocaleDateString('en-US', { weekday: 'long' });
  if (day && day.key !== eventDay && ctx.byDay.length > 2) {
    const own = ctx.byDay.find((d) => d.key === eventDay);
    if (own && day.avgRegistrations >= own.avgRegistrations * 1.4 && e.daysLeft > 10 && e.registrations < 5) {
      actions.push(`Consider moving it to a ${day.key}. Your ${day.key} events average ${day.avgRegistrations} registrations vs ${own.avgRegistrations} on ${eventDay}s.`);
    }
  }

  track.push('Views per day (is the promotion reaching people?)', `Conversion rate (aim for your average of ${pct(b.avgConversion)} or better)`);
  return { diagnosis, actions, track };
}

function promotion(ctx, e) {
  const actions = [];
  const diagnosis = [];
  if (e) diagnosis.push(`**${e.title}** has ${e.views} views (your average is ${ctx.baselines.avgViews}) and ${e.daysLeft} day(s) to go.`);
  const cat = top(ctx.byCategory);
  if (cat) diagnosis.push(`Your ${cat.key} events attract the most attention (${cat.avgViews} views on average).`);
  if (ctx.reachablePastParticipants > 0) actions.push(`Start with your warm audience: **${ctx.reachablePastParticipants}** past participants you can invite directly by email.`);
  actions.push('Use a three-step timeline: announce about 3 weeks before, remind 1 week before, last call 1 day before.');
  actions.push('Give partners and speakers a ready-made post and poster so sharing takes them 10 seconds.');
  actions.push('Make each post specific: one benefit, the date, and the link. Generic "join us" posts get ignored.');
  return { diagnosis, actions, track: ['Views after each post', 'Registrations within 48 hours of each push'] };
}

function scheduling(ctx) {
  const diagnosis = scheduleFacts(ctx);
  const actions = [];
  const day = top(ctx.byDay);
  const slot = top(ctx.bySlot);
  if (day && slot) actions.push(`Default to **${day.key} ${slot.key.toLowerCase()}** for your next event. That's where your history points.`);
  if (ctx.ml?.best_day) actions.push(`The ML recommender agrees on the day: "${ctx.ml.best_day.recommendation}" (${ctx.ml.best_day.confidence} confidence).`);
  const busy = ctx.upcoming.map((e) => fmtDate(e.start_date));
  if (busy.length) actions.push(`Avoid dates within 2 days of your existing events: ${busy.slice(0, 5).join('; ')}.`);
  actions.push('Publish at least 3 weeks ahead so the event has time to build up registrations.');
  if (!diagnosis.length) diagnosis.push('You need a few more past events before the data can show a clear best day or time.');
  return { diagnosis, actions, track: ['Average registrations by weekday', 'Average registrations by time slot'] };
}

function audience(ctx, e) {
  const groups = (e ? ctx.focusAges : ctx.ageGroups) || [];
  const known = groups.filter((g) => g.age_group !== 'Unknown');
  const total = known.reduce((s, g) => s + g.count, 0);
  const diagnosis = [];
  const actions = [];
  if (!total) {
    diagnosis.push('There isn\'t enough age data yet to describe your audience.');
    actions.push('Make age a field on the registration form so future insights are accurate.');
  } else {
    const main = known[0];
    diagnosis.push(`Your ${e ? `"${e.title}"` : 'overall'} audience is mostly **${main.age_group}** (${Math.round((main.count / total) * 100)}% of ${total} participants with a known age).`);
    if (['Under 20', '20-25'].includes(main.age_group)) actions.push('Reach this group through campus clubs, student ambassadors and Instagram or WhatsApp communities.');
    else actions.push('Reach this group through LinkedIn, professional communities and company or alumni networks.');
    actions.push(`Write the description for ${main.age_group}: use their language and the outcome they care about (skills, career, networking or fun).`);
    if (known.length > 1) actions.push(`Your second-largest group is ${known[1].age_group}. If you want to grow, a separate post for them is a cheap test.`);
  }
  const cat = top(ctx.byCategory);
  if (cat) actions.push(`${cat.key} is the category your audience responds to most (${cat.avgRegistrations} registrations on average).`);
  return { diagnosis, actions, track: ['Age mix of new registrations'] };
}

function newEvent(ctx) {
  const cat = top(ctx.byCategory);
  const diagnosis = [];
  const actions = [];
  if (cat) diagnosis.push(`Your best category is **${cat.key}**: ${cat.avgRegistrations} registrations on average across ${cat.events} event(s).`);
  diagnosis.push(...scheduleFacts(ctx));
  if (cat) actions.push(`Build the next event around ${cat.key} unless you're deliberately testing a new topic.`);
  const day = top(ctx.byDay);
  const slot = top(ctx.bySlot);
  if (day && slot) actions.push(`Schedule it on a ${day.key} in the ${slot.key.toLowerCase()}, published 3+ weeks ahead.`);
  actions.push(`Set a target of about ${Math.round(ctx.baselines.avgRegistrations)} registrations (your average), and check after the first week whether you're on pace.`);
  if (ctx.reachablePastParticipants > 0) actions.push(`Announce it first to your ${ctx.reachablePastParticipants} past participants before posting publicly.`);
  return { diagnosis, actions, track: ['Registrations in week 1 vs your target pace'] };
}

function crisis(ctx, e) {
  const diagnosis = [];
  const actions = [];
  if (e) diagnosis.push(`For **${e.title}** (${fmtDate(e.start_date)}), **${e.registrations}** people are registered and need to hear from you.`);
  actions.push('Decide within the next few hours: replace (another speaker or venue), switch format (online or hybrid), or postpone. Don\'t leave registrants guessing.');
  actions.push(e ? 'Export the participant list (Event page, "Export CSV") and email everyone with the change, the reason, and what they should do next.' : 'Export the participant list from the event page and email everyone with the change.');
  actions.push('If you postpone, give the new date in the same message and keep their registration, so they don\'t have to sign up again.');
  actions.push('Update the event title and description right away so new visitors see the correct information.');
  actions.push('Afterwards, keep a backup speaker or online option on file for future events.');
  return { diagnosis, actions, track: ['How many registrants confirm the new plan'] };
}

function capacity(ctx, e) {
  const diagnosis = [];
  if (e) diagnosis.push(`**${e.title}** has ${e.registrations} registrations and is projected to reach ${e.projectedRegistrations}.`);
  const actions = [
    'Open a waitlist instead of closing registration. It tells you the real demand, and you can fill dropouts from it.',
    'Plan for some no-shows, especially for free events. Confirm attendance 2 days before and release seats that aren\'t confirmed.',
    'If demand keeps growing, add a second session or a live stream rather than overfilling the venue.',
  ];
  return { diagnosis, actions, track: ['Waitlist size', 'Confirmed vs registered'] };
}

function noShow(ctx, e) {
  return {
    diagnosis: ['EventFlow records registrations but not check-ins yet, so I can\'t measure your no-show rate directly.', e ? `**${e.title}** has ${e.registrations} registrations.` : ''].filter(Boolean),
    actions: [
      'Send a calendar invite right after registration. It is the simplest way to reduce no-shows.',
      'Send reminders 24 hours and 2 hours before, with the location or joining link in the first line.',
      'Ask people to confirm attendance 2 days before. Release unconfirmed seats to your waitlist.',
      'Record check-ins at the door (even a simple list) so you can measure attendance next time.',
    ],
    track: ['Confirmations vs registrations', 'Check-ins vs registrations'],
  };
}

function performance(ctx) {
  const t = ctx.totals;
  const b = ctx.baselines;
  const diagnosis = [`You have run **${t.past}** event(s) and have **${t.upcoming}** upcoming, with **${t.registrations}** registrations from **${t.views}** views in total (average conversion ${pct(b.avgConversion)}).`];
  const tr = ctx.trend;
  if (tr && (tr.last_30d || tr.prev_30d)) {
    const change = tr.prev_30d ? Math.round(((tr.last_30d - tr.prev_30d) / tr.prev_30d) * 100) : null;
    diagnosis.push(`Registrations in the last 30 days: **${tr.last_30d}** vs ${tr.prev_30d} in the 30 days before${change !== null ? ` (${change >= 0 ? '+' : ''}${change}%)` : ''}.`);
  }
  const best = [...ctx.past].sort((a, b2) => b2.registrations - a.registrations)[0];
  const worst = [...ctx.past].sort((a, b2) => a.registrations - b2.registrations)[0];
  const actions = [];
  if (best) actions.push(`Repeat what worked in **${best.title}** (${best.registrations} registrations, ${best.category}, ${fmtDate(best.start_date)}).`);
  if (worst && worst !== best) actions.push(`Avoid repeating the setup of **${worst.title}** (${worst.registrations} registrations) without changing the topic, day or promotion.`);
  actions.push(...scheduleFacts(ctx));
  const atRisk = ctx.upcoming.filter((e) => e.status === 'at_risk');
  if (atRisk.length) actions.push(`**${atRisk.length}** upcoming event(s) are at risk: ${atRisk.map((e) => e.title).join(', ')}. Ask me about them.`);
  return { diagnosis, actions, track: ['Monthly registrations', 'Average conversion rate'] };
}

function general(ctx, e) {
  if (e) {
    // A question about one event: give its status and the matching advice
    const r = lowRegistrations(ctx, e);
    return { diagnosis: r.diagnosis, actions: r.actions.slice(0, 3), track: r.track };
  }
  const p = performance(ctx);
  return {
    diagnosis: p.diagnosis,
    actions: ctx.alerts.length ? ctx.alerts.slice(0, 3).map((a) => `${a.title}: ${a.message}`) : p.actions.slice(0, 3),
    track: [],
  };
}


// Ready-to-edit templates so "write me a ..." works even without an LLM.
function draft(ctx, e) {
  const msg = (ctx.message || '').toLowerCase();
  if (!e) {
    return { diagnosis: ['Tell me which event this is for (use its title) and I\'ll fill in the details.'], actions: [], track: [], draft: null };
  }
  const when = new Date(e.start_date);
  const date = when.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const where = e.location || '[venue / joining link]';
  const hook = (e.description || '').split(/(?<=\.)\s/)[0] || '[one line on what attendees will get]';
  let title;
  let body;
  if (/postpone|cancel|change|update|registrant|speaker|venue/.test(msg) && /email|mail|message|registrant/.test(msg)) {
    title = 'Email to registrants about a change';
    body = `Subject: Update on ${e.title} - ${date}\n\nHi {name},\n\nThank you for registering for ${e.title}. We have an important update: [describe the change, e.g. new date, new speaker or online format].\n\nWhat this means for you: [your registration is still valid / new joining details].\n\nWe're sorry for the inconvenience. If you have questions, just reply to this email.\n\nSee you there,\n${ctx.organizerName || '[Your name]'}`;
  } else if (/last.?call/.test(msg)) {
    title = 'Last-call message';
    body = `⏰ Last call: ${e.title} is ${e.daysLeft <= 1 ? 'tomorrow' : `in ${e.daysLeft} days`}!\n\n${hook}\n\n📅 ${date}, ${time}\n📍 ${where}\n\n${e.registrations} people have already registered. Join them: [registration link]`;
  } else if (/remind/.test(msg)) {
    title = 'Reminder for registered participants';
    body = `Hi {name}, a quick reminder that ${e.title} is on ${date} at ${time}.\n\n📍 ${where}\n\nAdd it to your calendar and bring a friend if you like: [registration link]. See you there!`;
  } else if (/description/.test(msg)) {
    title = 'Event description';
    body = `${e.title}\n\nWho it's for: [your audience, e.g. students and early-career developers]\nWhat you'll get: [2-3 concrete outcomes]\n\nAgenda\n- [time] [session]\n- [time] [session]\n\nSpeaker: [name, one-line credibility]\n📅 ${date}, ${time} · 📍 ${where}\n\nSeats are limited. Register now.`;
  } else {
    title = 'Social media post';
    body = `🚀 ${e.title}\n\n${hook}\n\n📅 ${date}, ${time}\n📍 ${where}\n\n✅ [benefit 1]\n✅ [benefit 2]\n✅ [benefit 3]\n\nSeats are limited. Register here: [link]\n\n#${(e.category || 'event').replace(/\s+/g, '')} #events`;
  }
  return {
    diagnosis: [`Here's a ${title.toLowerCase()} for **${e.title}**. Replace the parts in [brackets] before sending.`],
    actions: [],
    track: [],
    draft: { title, body },
  };
}

const HANDLERS = {
  draft,
  low_registrations: lowRegistrations,
  low_conversion: lowRegistrations,
  promotion,
  scheduling,
  audience,
  new_event: newEvent,
  crisis,
  capacity,
  no_show: noShow,
  performance,
  general,
};

const FOLLOW_UPS = {
  draft: ['Make it shorter', 'Write a reminder for registered people', 'How do I promote it?'],
  low_registrations: ['Write a last-call message for this event', 'What day should my next event be?', 'Who is my audience?'],
  low_conversion: ['Rewrite my event description', 'How do I promote it better?'],
  promotion: ['Write a LinkedIn post for this event', 'Which events are at risk?'],
  scheduling: ['Plan my next event', 'How am I doing overall?'],
  audience: ['How do I reach more students?', 'What category works best?'],
  new_event: ['When should I schedule it?', 'How do I promote it?'],
  crisis: ['Draft the email to registrants', 'Should I postpone or go online?'],
  capacity: ['How do I set up a waitlist?', 'How do I reduce no-shows?'],
  no_show: ['Write a reminder message', 'Which events are at risk?'],
  performance: ['Which events are at risk?', 'Plan my next event'],
  general: ['How am I doing overall?', 'Which events are at risk?', 'Plan my next event'],
};

function solve(ctx) {
  const intent = ctx.intent.intent;
  const handler = HANDLERS[intent] || general;
  const result = handler(ctx, ctx.focus);
  return { ...result, followUps: FOLLOW_UPS[intent] || FOLLOW_UPS.general };
}

function toMarkdown(result, ctx) {
  const lines = [];
  if (ctx.focus && ctx.focusReason === 'weakest_upcoming') {
    lines.push(`_You didn't name an event, so I looked at the one that needs the most help: **${ctx.focus.title}**._`, '');
  } else if (ctx.focus && ctx.focusReason === 'next_upcoming') {
    lines.push(`_I've assumed you mean your next event, **${ctx.focus.title}**. Tell me if it's a different one._`, '');
  }
  if (result.draft) lines.push(...result.diagnosis, '');
  else if (result.diagnosis.length) lines.push('**What the data shows**', ...result.diagnosis.map((d) => `- ${d}`), '');
  if (result.actions.length) lines.push('**What to do**', ...result.actions.map((a, i) => `${i + 1}. ${a}`), '');
  if (result.draft) lines.push(`**${result.draft.title}**`, '', '```text', result.draft.body, '```', '');
  if (result.track && result.track.length) lines.push('**What to track**', ...result.track.map((t) => `- ${t}`));
  return lines.join('\n').trim();
}

module.exports = { solve, toMarkdown, FOLLOW_UPS };
