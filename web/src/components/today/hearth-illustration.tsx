import { Campfire } from '@/components/fire/campfire';

/** Empty Today, empty Routines and the moment flow: the campfire, kindled, at 96 px without its own glow. Decorative, hidden in calm mode. */
export function HearthIllustration() {
  return <Campfire state="kindled" glow={false} className="size-[96px]" />;
}
