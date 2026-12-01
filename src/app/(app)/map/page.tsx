import { MapScreen } from "@/features/map/MapScreen";
import { resolveMapProvider } from "@/lib/map/provider";
export default function MapPage() { return <MapScreen provider={resolveMapProvider()} />; }
