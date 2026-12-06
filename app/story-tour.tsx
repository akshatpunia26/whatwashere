"use client";

import { useState } from "react";
import type { Catalogue, Story } from "./atlas-types";
import styles from "./page.module.css";

export default function StoryTour({ catalog, step, onStep }: {
  catalog: Catalogue; step: number; onStep: (next: number) => void;
}) {
  const story = catalog.stories[step];
  return (
    <div className={styles.tour}>
      <p className={styles.eyebrow}>Story {step + 1} of {catalog.stories.length} · {story.date.slice(0, 4)}</p>
      <h2>{story.title}</h2>
      <p className={styles.placeName}>{story.place}</p>
      <p className={styles.quiet}>{story.point ? "The pin shows the documented location." : "The research gives no verified pin for this story."}</p>
      <p>{story.body}</p>
      <a href={story.source} target="_blank" rel="noreferrer">{story.publisher || "Read the source"} ↗</a>
      <Trivia key={story.id} story={story} />
      <nav className={styles.tourNav} aria-label="Tour navigation">
        <button type="button" onClick={() => onStep(step - 1)} disabled={step === 0}>← Previous</button>
        <button type="button" onClick={() => onStep(step + 1)} disabled={step === catalog.stories.length - 1}>Next story →</button>
      </nav>
      <details>
        <summary>Choose a story</summary>
        <ul className={styles.storyIndex}>
          {catalog.stories.map((item, index) => <li key={item.id}>
            <button type="button" onClick={() => onStep(index)} aria-current={index === step ? "step" : undefined}>
              {item.date.slice(0, 4)} · {item.title}
            </button>
          </li>)}
        </ul>
      </details>
      <details>
        <summary>Research leads ({catalog.leads.length})</summary>
        <p>These entries are reference notes or ideas for follow-up research.</p>
        <ul className={styles.storyIndex}>
          {catalog.leads.map((lead) => <li key={lead.id}>
            {lead.source ? <a href={lead.source} target="_blank" rel="noreferrer">{lead.title} ↗</a> : lead.title}
          </li>)}
        </ul>
      </details>
    </div>
  );
}

function Trivia({ story }: { story: Story }) {
  const [answer, setAnswer] = useState<number | null>(null);
  if (!story.question || story.answer < 0) return null;
  return (
    <details className={styles.trivia}>
      <summary>Try the trivia question</summary>
      <fieldset>
        <legend>{story.question}</legend>
        {story.choices.map((label, i) => <button type="button" key={label} onClick={() => setAnswer(i)}
          aria-pressed={answer === i}>{label}</button>)}
      </fieldset>
      <p role="status">{answer === null ? "" :
        answer === story.answer ? "Correct." : `The answer is ${story.choices[story.answer]}.`}</p>
    </details>
  );
}
