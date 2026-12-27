"use client";

// Support chat panel (Rob, Dec 16, 2026): free in-app quick answers,
// no outside vendor. Tap a topic or type a question — matching is
// keyword-based and honest: when nothing matches, it says so and
// offers the email path to a person instead of guessing.

import { useState } from "react";
import { sendSupportMessage } from "@/lib/actions/support";

interface Topic {
  id: string;
  label: string;
  keywords: string[];
  answer: string;
}

const TOPICS: Topic[] = [
  {
    id: "signup",
    label: "Signup & confirmation email",
    keywords: ["sign up", "signup", "confirm", "confirmation", "verify", "email link", "account"],
    answer:
      "Create your account, then check your inbox for a confirmation link from FieldNDesk and tap it. No email after a few minutes? Check spam, and make sure the address was typed right. The owner creates the business; teammates choose “I'm joining my crew” and enter the invite code.",
  },
  {
    id: "free",
    label: "Free plan — 4 jobs",
    keywords: ["free", "4 jobs", "limit", "jobs a month", "job limit"],
    answer:
      "The free plan covers 4 jobs a month, every month, no card needed. When you hit the limit you can start two months free (your choice, in Setup → Billing) or subscribe for unlimited jobs.",
  },
  {
    id: "trial",
    label: "Two months free",
    keywords: ["trial", "two months", "2 months", "free months"],
    answer:
      "The two free months are your choice — start them anytime in Setup → Billing, no card required. You get the full plan with no job limit. When the two months end, if you haven't subscribed you're back on the free plan automatically. Nothing is charged and nothing is deleted.",
  },
  {
    id: "pricing",
    label: "Pricing",
    keywords: ["price", "pricing", "cost", "99", "75", "900", "how much", "plan"],
    answer:
      "Paid plan: $49.99 a month month-to-month, or $499 billed annually. Unlimited field seats either way, and the job limit lifts. We only ask for a card when you choose to pay; billing is automatic from then on.",
  },
  {
    id: "roles",
    label: "Office vs field",
    keywords: ["office", "field", "role", "money", "see everything", "crew see"],
    answer:
      "Office sees everything: quotes, invoices, payments, the price book, and the money. Field sees their assigned jobs plus unassigned crew jobs — photos, notes, costs — never a job assigned to someone else, and never money. The owner is office automatically; teammates join as field and the office can promote them in Setup → Team.",
  },
  {
    id: "invite",
    label: "Invite codes",
    keywords: ["invite", "code", "join", "teammate", "add user", "add crew"],
    answer:
      "The owner finds the invite code in Setup → Team and reads it to the teammate. They create their account, choose “I'm joining my crew”, and enter the code. Making a new code locks out anyone who only had the old one.",
  },
  {
    id: "estimates",
    label: "Estimates & the Advisor",
    keywords: ["estimate", "advisor", "dictate", "mic", "talk", "draft", "price book"],
    answer:
      "Open the job and talk the work through with the mic — what needs doing, sizes, materials, roughly how long, any prices you know. The Advisor drafts the line items for the office to check. Prices are never made up: they come from what you said or your price book, and anything unpriced is flagged for the office. Nothing reaches the customer until the office approves.",
  },
  {
    id: "billing",
    label: "Billing & cancelling",
    keywords: ["billing", "cancel", "card", "charge", "subscription", "refund", "pay"],
    answer:
      "No card is asked for until you choose to pay. Subscribing happens in Setup → Billing and billing is automatic after that. Cancelling ends the paid plan at the end of the period you paid for; your data stays readable and exportable either way.",
  },
];

export function matchTopic(question: string): Topic | null {
  const q = question.toLowerCase();
  let best: Topic | null = null;
  let bestHits = 0;
  for (const topic of TOPICS) {
    const hits = topic.keywords.filter((k) => q.includes(k)).length;
    if (hits > bestHits) {
      best = topic;
      bestHits = hits;
    }
  }
  return bestHits > 0 ? best : null;
}

export function SupportChat({
  businessName,
  accountEmail,
}: {
  businessName: string;
  accountEmail: string;
}) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [missed, setMissed] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [replyEmail, setReplyEmail] = useState(accountEmail);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [limitNote, setLimitNote] = useState<string | null>(null);

  const submit = async () => {
    if (!message.trim() || !replyEmail.trim()) return;
    setSending(true);
    setSendFailed(false);
    setLimitNote(null);
    try {
      const r = await sendSupportMessage({ replyEmail: replyEmail.trim(), message: message.trim() });
      if (r.sent) setSent(true);
      else if (r.reason === "rate_limited") setLimitNote(r.message);
      else setSendFailed(true);
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  };

  const ask = () => {
    const q = question.trim();
    if (!q) return;
    const topic = matchTopic(q);
    if (topic) {
      setAnswer(topic.answer);
      setMissed(null);
    } else {
      setAnswer(null);
      setMissed(q);
    }
  };

  const mailto = (body: string) =>
    `mailto:fieldndesk@gmail.com?subject=${encodeURIComponent(
      `FieldNDesk support — ${businessName || "my business"}`,
    )}&body=${encodeURIComponent(
      `Business: ${businessName}\nAccount email: ${accountEmail}\n\n${body}\n`,
    )}`;

  return (
    <div className="mt-2">
      <p className="text-sm" style={{ margin: 0 }}>
        <strong>Support chat</strong> — tap a topic or ask below.
      </p>
      <div className="mt-2 row-wrap">
        {TOPICS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="btn-ghost"
            onClick={() => {
              setAnswer(t.answer);
              setMissed(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {answer && (
        <p className="mt-2 text-sm" role="status" style={{ margin: "0.5rem 0 0" }}>
          {answer}
        </p>
      )}
      <div className="mt-2">
        <label className="label" htmlFor="support-question">Ask a question</label>
        <input
          id="support-question"
          className="input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") ask();
          }}
          placeholder="e.g. how do invite codes work?"
        />
        <div className="mt-2">
          <button type="button" className="btn-accent btn-metal-accent" onClick={ask}>
            Ask
          </button>
        </div>
      </div>
      {missed && (
        <p className="mt-2 text-sm" role="status" style={{ margin: "0.5rem 0 0" }}>
          I don&apos;t have a quick answer for that one — send it to a person and
          we&apos;ll get back to you.
        </p>
      )}
      <div className="mt-2">
        {!showForm && !sent && (
          <button
            type="button"
            className="btn-accent btn-metal-accent"
            onClick={() => {
              setShowForm(true);
              if (missed && !message) setMessage(missed);
            }}
          >
            Talk to a person
          </button>
        )}
        {sent && (
          <p className="text-sm" role="status" style={{ margin: 0 }}>
            Message sent — a person will reply to {replyEmail}, usually within one
            business day.
          </p>
        )}
        {showForm && !sent && (
          <div>
            <p className="text-sm" style={{ margin: 0 }}>
              <strong>Message support</strong> — {businessName || "your business"} is
              filled in for you.
            </p>
            <div className="mt-2">
              <label className="label" htmlFor="support-reply-email">Reply email</label>
              <input
                id="support-reply-email"
                className="input"
                type="email"
                value={replyEmail}
                onChange={(e) => setReplyEmail(e.target.value)}
              />
            </div>
            <div className="mt-2">
              <label className="label" htmlFor="support-message">Message</label>
              <textarea
                id="support-message"
                className="input"
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="What happened? Screen + what you tapped helps."
              />
            </div>
            <div className="mt-2 row-wrap">
              <button
                type="button"
                className="btn-accent btn-metal-accent"
                disabled={sending || !message.trim() || !replyEmail.trim()}
                onClick={() => void submit()}
              >
                {sending ? "Sending…" : "Send to support"}
              </button>
              <a
                className="btn-ghost"
                href={mailto(message.trim() || (missed ? `My question: ${missed}` : "What happened (screen + what you tapped):"))}
              >
                Or use your email app
              </a>
            </div>
            {limitNote && (
              <p className="mt-1 text-xs" role="alert">{limitNote}</p>
            )}
            {sendFailed && (
              <p className="mt-1 text-xs" role="alert">
                That didn&apos;t send — use “Or use your email app” above and it goes
                straight to fieldndesk@gmail.com.
              </p>
            )}
            <p className="mt-1 text-xs muted">
              Goes to fieldndesk@gmail.com. We usually reply within one business day.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
