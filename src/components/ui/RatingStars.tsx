import React, { useState } from "react";
import styles from "./RatingStars.module.css";

const STAR = "★";
const ACTIVE_COLOR = "#ffd700";
const MUTED_COLOR = "var(--tagify-rating-control-muted, var(--spice-button-disabled))";

interface RatingStarsProps {
  /** The rating to show, from 0 to `count`. */
  value: number;
  /** Called with the picked rating. Leave it out for read-only stars. */
  onChange?: (rating: number) => void;
  count?: number;
  /** Star size in pixels. */
  size?: number;
  /** Allow half-star ratings (left half of a star picks x.5). */
  isHalf?: boolean;
  activeColor?: string;
  color?: string;
  /** Rating with the number and arrow keys when focused. Off when a parent handles the keyboard. */
  a11y?: boolean;
}

/**
 * Star rating that follows `value` on every render.
 *
 * It replaces react-rating-stars-component, which only reads `value` on mount and renders no
 * stars until an effect after the first paint. Callers had to remount it with a rating key, so
 * every rating change showed an empty row for a few frames.
 */
export function RatingStars({
  value,
  onChange,
  count = 5,
  size = 15,
  isHalf = false,
  activeColor = ACTIVE_COLOR,
  color = MUTED_COLOR,
  a11y = true,
}: RatingStarsProps) {
  const editable = typeof onChange === "function";
  const [hoverValue, setHoverValue] = useState<number | null>(null);
  const shown = editable && hoverValue !== null ? hoverValue : value;

  const valueAt = (event: React.MouseEvent<HTMLSpanElement>, index: number) => {
    if (!isHalf) return index + 1;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX - rect.left > rect.width / 2 ? index + 1 : index + 0.5;
  };

  const pick = (next: number) => {
    const bounded = Math.min(count, Math.max(0, next));
    if (bounded !== value) onChange?.(bounded);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const { key } = event;
    const digit = Number(key);
    if (Number.isInteger(digit) && digit > 0 && digit <= count) {
      pick(digit);
      return;
    }
    const step = isHalf ? 0.5 : 1;
    if ((key === "ArrowUp" || key === "ArrowRight") && value < count) {
      event.preventDefault();
      pick(value + step);
    } else if ((key === "ArrowDown" || key === "ArrowLeft") && value > step) {
      event.preventDefault();
      pick(value - step);
    }
  };

  const stars = Array.from({ length: count }, (_, index) => {
    const full = index + 1 <= shown;
    const half = isHalf && !full && shown - index >= 0.5;
    return (
      <span
        key={index}
        className={styles.star}
        data-index={index}
        data-state={full ? "full" : half ? "half" : "empty"}
        style={{
          color: full ? activeColor : color,
          cursor: editable ? "pointer" : "default",
          fontSize: `${size}px`,
        }}
        onMouseMove={editable ? (event) => setHoverValue(valueAt(event, index)) : undefined}
        onClick={editable ? (event) => pick(valueAt(event, index)) : undefined}
      >
        {half ? (
          <span className={styles.halfFill} style={{ color: activeColor }} aria-hidden="true">
            {STAR}
          </span>
        ) : null}
        {STAR}
      </span>
    );
  });

  return (
    <div className={styles.wrapper}>
      <div
        className={styles.stars}
        tabIndex={editable && a11y ? 0 : undefined}
        aria-label="add rating by typing an integer from 0 to 5 or pressing arrow keys"
        onKeyDown={editable && a11y ? handleKeyDown : undefined}
        onMouseLeave={editable ? () => setHoverValue(null) : undefined}
      >
        {stars}
        <p className={styles.status} role="status">
          {value}
        </p>
      </div>
    </div>
  );
}

export default RatingStars;
