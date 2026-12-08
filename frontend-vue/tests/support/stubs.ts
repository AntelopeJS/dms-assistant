import { UButton } from "./stand-ins/UButton";
import { UKbd } from "./stand-ins/UKbd";
import { ULink } from "./stand-ins/ULink";
import { UBadge } from "./stand-ins/UBadge";
import { UModal } from "./stand-ins/UModal";
import { UDropdownMenu } from "./stand-ins/UDropdownMenu";
import { UPopover } from "./stand-ins/UPopover";
import { UInput } from "./stand-ins/UInput";
import { UTextarea } from "./stand-ins/UTextarea";
import { UFormField } from "./stand-ins/UFormField";
import { DmsSegmentedControl } from "./stand-ins/DmsSegmentedControl";
import { DmsEmptyState } from "./stand-ins/DmsEmptyState";
import { DmsStatusPill } from "./stand-ins/DmsStatusPill";
import { DmsRadioRow } from "./stand-ins/DmsRadioRow";
import { DmsRowButton } from "./stand-ins/DmsRowButton";
import { DmsGridTable } from "./stand-ins/DmsGridTable";

/** Every Nuxt UI and DMS component the panel draws, as light stand-ins. */
export const PANEL_STUBS = {
	UIcon: true,
	UButton,
	UKbd,
	ULink,
	UBadge,
	UModal,
	UDropdownMenu,
	UPopover,
	UInput,
	UTextarea,
	UFormField,
	DmsSegmentedControl,
	DmsEmptyState,
	DmsStatusPill,
	DmsIconWell: true,
	DmsRadioRow,
	DmsRowButton,
	DmsGridTable,
};
