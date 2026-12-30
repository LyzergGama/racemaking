import { NavigationScreen } from "@/features/navigation/NavigationScreen";
import { resolveMapProvider } from "@/lib/map/provider";

export const dynamic = "force-dynamic";

export default function NavigatePage() {
  return <NavigationScreen provider={resolveMapProvider()} />;
}
