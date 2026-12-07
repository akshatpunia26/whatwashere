"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { Story, StoryLocation } from "./atlas-types";
import styles from "./page.module.css";

export default function StoryTour({ stories, step, onStep, onLocation }: {
  stories: Story[];
  step: number;
  onStep: (next: number) => void;
  onLocation: (place: StoryLocation) => void;
}) {
  const story = stories[step];
  return (
    <div className={styles.tour}>
      <div className={styles.tourPicker}>
        <label htmlFor="tour-stop">Stop {step + 1} of {stories.length}</label>
        <select id="tour-stop" value={step} onChange={(event) => onStep(Number(event.target.value))}>
          {stories.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}
        </select>
      </div>
      <StoryCard key={story.id} story={story} onLocation={onLocation} />
      <nav className={styles.tourNav} aria-label="Tour navigation">
        <button type="button" onClick={() => onStep(step - 1)} disabled={step === 0}>← Previous</button>
        <button type="button" onClick={() => onStep(step + 1)} disabled={step === stories.length - 1}>Next stop →</button>
      </nav>
    </div>
  );
}

function StoryCard({ story, onLocation }: {
  story: Story;
  onLocation: (place: StoryLocation) => void;
}) {
  const [answer, setAnswer] = useState<number | null>(null);
  const [skipped, setSkipped] = useState(false);
  const answerRef = useRef<HTMLDivElement>(null);
  const reveal = answer !== null || skipped || !story.question || story.answer < 0;
  useEffect(() => {
    if (answer !== null || skipped) answerRef.current?.focus();
  }, [answer, skipped]);
  return (
    <article>
      <p className={styles.eyebrow}>{[story.date.slice(0, 4), story.category].filter(Boolean).join(" · ")}</p>
      <h2>{story.title}</h2>
      {story.photo ? (
        <figure className={styles.storyPhoto}>
          <Image src={`/stories/${story.photo.file}`} alt={story.photo.caption}
            width={800} height={500} unoptimized />
          <figcaption>{story.photo.caption} · <a href={story.photo.source}>{story.photo.credit}</a>
            {story.photo.license ? <> · <a href={story.photo.license}>License</a></> : null}
          </figcaption>
        </figure>
      ) : null}

      {!reveal ? (
        <div className={styles.storyQuestion}>
          <fieldset>
            <legend>{story.question}</legend>
            {story.choices.map((choice, index) => (
              <button type="button" key={choice} onClick={() => setAnswer(index)}>{choice}</button>
            ))}
          </fieldset>
          <button type="button" className={styles.skipQuestion} onClick={() => setSkipped(true)}>Read the story</button>
        </div>
      ) : (
        <div ref={answerRef} className={styles.storyAnswer} tabIndex={-1}>
          {answer !== null ? <p className={styles.answerResult}>
            {answer === story.answer ? "Correct." : `The answer is ${story.choices[story.answer]}.`}
          </p> : null}
          <p>{story.body}</p>
          {story.locations.length ? (
            <div className={styles.storyStops} aria-label="Story locations">
              {story.locations.map((place) => (
                <button type="button" key={place.label} onClick={() => onLocation(place)}>↗ {place.label}</button>
              ))}
            </div>
          ) : story.place ? <p className={styles.quiet}>{story.place}</p> : null}
          <a href={story.source} target="_blank" rel="noreferrer">Read the source ↗</a>
        </div>
      )}
    </article>
  );
}
