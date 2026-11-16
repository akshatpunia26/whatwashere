"use client";

import styles from "./page.module.css";

export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <main className={styles.fatalError}>
      <p className={styles.eyebrow}>Map recovery</p>
      <h1>The map hit an unexpected edge.</h1>
      <p>Your data is safe. Restart the viewer to rebuild the map layers.</p>
      <button type="button" onClick={reset}>
        Restart viewer
      </button>
    </main>
  );
}
