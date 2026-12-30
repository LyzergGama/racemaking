import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  GitFork,
  GitMerge,
  Navigation,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { ManeuverModifier, ManeuverType } from "./types";

type Props = {
  type: ManeuverType;
  modifier: ManeuverModifier;
  size?: number;
  className?: string;
};

/** High-contrast vector turn-by-turn icon mapped from normalized routing maneuvers. */
export function ManeuverIcon({ type, modifier, size = 32, className }: Props) {
  const props = { size, strokeWidth: 2.5, "aria-hidden": true as const, className };

  if (type === "arrive") return <Flag {...props} />;
  if (type === "depart") return <Navigation {...props} />;
  if (type === "uturn" || modifier === "uturn") return <RotateCcw {...props} />;
  if (type === "roundabout") return <RefreshCw {...props} />;
  if (type === "fork") return <GitFork {...props} />;
  if (type === "merge") return <GitMerge {...props} />;

  if (type === "off_ramp" || type === "on_ramp") {
    if (modifier === "left" || modifier === "slight_left" || modifier === "sharp_left") {
      return <ArrowUpLeft {...props} />;
    }
    if (modifier === "right" || modifier === "slight_right" || modifier === "sharp_right") {
      return <ArrowUpRight {...props} />;
    }
    return <ArrowUp {...props} />;
  }

  if (type === "turn") {
    switch (modifier) {
      case "sharp_left":
      case "left":
        return <CornerUpLeft {...props} />;
      case "slight_left":
        return <ArrowUpLeft {...props} />;
      case "sharp_right":
      case "right":
        return <CornerUpRight {...props} />;
      case "slight_right":
        return <ArrowUpRight {...props} />;
      case "straight":
      default:
        return <ArrowUp {...props} />;
    }
  }

  return <ArrowUp {...props} />;
}
