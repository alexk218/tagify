import React from "react";
// eslint-disable-next-line css-modules/no-unused-class -- same banner as the Community invitations
import promptStyles from "../community/CommunityConnectPrompt.module.css";
import { RETURN_NUDGE_TEXT, RETURN_NUDGE_TITLE } from "./returnNudgeRules";

/** One line pointing to the first tag, in the same banner as the other prompts. */
export function ReturnNudge({ onDismiss }: { onDismiss: () => void }) {
  return (
    <section className={`${promptStyles.prompt} ${promptStyles.connect}`} aria-labelledby="return-nudge-title" aria-describedby="return-nudge-description">
      <div className={promptStyles.text}>
        <h2 id="return-nudge-title" className={promptStyles.title}>{RETURN_NUDGE_TITLE}</h2>
        <p id="return-nudge-description" className={promptStyles.description}>{RETURN_NUDGE_TEXT}</p>
      </div>
      <div className={promptStyles.actions}>
        <button type="button" className={promptStyles.primary} onClick={onDismiss}>Got it</button>
      </div>
    </section>
  );
}
