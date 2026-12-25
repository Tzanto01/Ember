import { Campfire } from '@/components/fire/campfire';

/**
 * The campfire behind "I need a moment": its glow and halo swell and settle at the paced-breathing tempo (in 4 s, out
 * 6 s) and fade out while a breathing player (`[data-breath='running']`) runs.
 */
export function MomentFire() {
  return (
    <div className="ember-camp">
      <div className="ember-camp-rest" />
      <div className="ember-camp-swell">
        <div className="ember-camp-glow" />
        <div className="ember-camp-halo" />
      </div>
      <Campfire state="kindled" glow={false} detail="small" />
    </div>
  );
}
