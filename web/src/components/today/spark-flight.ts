import './spark-flight.css';

/** How long a check-in's spark takes to the campfire. */
export const sparkFlightMs = 560;

/** How long the fire's flare stays the thing to watch after a check-in's reward ended. */
export const flareRestMs = 700;

const centre = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

/**
 * Sends one spark on an arc from `from` to the flame of `fire`, over the page and out of reach of taps and assistive
 * technology. It removes itself on arrival. Does nothing without the Web Animations API or in forced colours.
 */
export function flySpark(from: Element, fire: Element): void {
  if (!('animate' in from) || window.matchMedia?.('(forced-colors: active)').matches) return;
  const start = centre(from);
  const end = centre(fire);
  const bend = { x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - 60 };
  const spark = document.createElement('i');
  spark.className = 'spark-flight';
  spark.setAttribute('aria-hidden', 'true');
  document.body.append(spark);
  const steps = 14;
  const frames = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const along = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;
    const x = along(start.x, bend.x, end.x);
    const y = along(start.y, bend.y, end.y);
    return {
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1.15 - 0.6 * t).toFixed(2)})`,
      opacity: i === 0 ? 0 : 1,
    };
  });
  const flight = spark.animate(frames, { duration: sparkFlightMs, easing: 'cubic-bezier(0.45, 0.05, 0.6, 1)' });
  const done = () => spark.remove();
  flight.onfinish = done;
  flight.oncancel = done;
}
