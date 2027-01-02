"use client";

import { useTranslations } from "next-intl";
import { TechLabel } from "@/components/ui";
import {
  DISCOVERY_SORTS,
  SESSION_CATEGORIES,
  TIME_WINDOWS,
  VEHICLE_KINDS,
  activeFilterCount,
  type DiscoveryFilters as Filters,
  type DiscoverySort,
  type SessionCategory,
  type TimeWindow,
  type VehicleKind,
} from "./discovery/types";

const selectCls =
  "mt-1 min-h-11 w-full border border-line bg-obsidian px-3 text-sm text-bone transition-colors focus:border-signal focus:outline-none";

export function DiscoveryFilters({
  id,
  filters,
  onChange,
  sort,
  onSortChange,
}: {
  id: string;
  filters: Filters;
  onChange: (next: Filters) => void;
  sort?: DiscoverySort;
  onSortChange?: (next: DiscoverySort) => void;
}) {
  const t = useTranslations("discovery");
  return (
    <div
      id={id}
      role="group"
      aria-label={t("filtersTitle")}
      className="rm-hud-panel rm-hud-brackets space-y-3 border-t-2 border-t-signal p-3.5 backdrop-blur-md"
    >
      <div>
        <label htmlFor={`${id}-category`} className="block">
          <TechLabel>{t("fCategory")}</TechLabel>
        </label>
        <select
          id={`${id}-category`}
          className={selectCls}
          value={filters.category ?? ""}
          onChange={(e) => onChange({ ...filters, category: (e.target.value || null) as SessionCategory | null })}
        >
          <option value="">{t("any")}</option>
          {SESSION_CATEGORIES.map((c) => (
            <option key={c} value={c}>{t(`category.${c}`)}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-vehicle`} className="block">
          <TechLabel>{t("fVehicle")}</TechLabel>
        </label>
        <select
          id={`${id}-vehicle`}
          className={selectCls}
          value={filters.vehicleKind ?? ""}
          onChange={(e) => onChange({ ...filters, vehicleKind: (e.target.value || null) as VehicleKind | null })}
        >
          <option value="">{t("any")}</option>
          {VEHICLE_KINDS.map((v) => (
            <option key={v} value={v}>{t(`vehicle.${v}`)}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-within`} className="block">
          <TechLabel>{t("fWithin")}</TechLabel>
        </label>
        <select
          id={`${id}-within`}
          className={selectCls}
          value={filters.within ?? ""}
          onChange={(e) => onChange({ ...filters, within: (e.target.value || null) as TimeWindow | null })}
        >
          <option value="">{t("anyTime")}</option>
          {TIME_WINDOWS.map((w) => (
            <option key={w} value={w}>{t(`within.${w}`)}</option>
          ))}
        </select>
      </div>
      {sort && onSortChange && (
        <div>
          <label htmlFor={`${id}-sort`} className="block">
            <TechLabel>{t("fSort")}</TechLabel>
          </label>
          <select
            id={`${id}-sort`}
            className={selectCls}
            value={sort}
            onChange={(e) => onSortChange(e.target.value as DiscoverySort)}
          >
            {DISCOVERY_SORTS.map((s) => (
              <option key={s} value={s}>{t(`sort.${s}`)}</option>
            ))}
          </select>
        </div>
      )}
      <button
        type="button"
        className="rm-press min-h-11 cursor-pointer border border-line bg-obsidian px-3 font-mono text-xs uppercase tracking-widest text-ash hover:border-signal hover:text-bone disabled:cursor-not-allowed disabled:opacity-40"
        disabled={activeFilterCount(filters) === 0}
        onClick={() => onChange({ category: null, vehicleKind: null, within: null })}
      >
        {t("reset")}
      </button>
    </div>
  );
}
