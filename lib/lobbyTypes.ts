export type EventRow = {
  id: string;
  kind: "scrim" | "tournament" | "league";
  title: string;
  mode: string | null;
  maps: string[];
  starts_at: string;
  entry_fee_paise: number;
  early_bird_fee_paise: number | null;
  early_bird_slots: number | null;
  prize_pool_paise: number;
  max_slots: number;
  filled_slots: number;
  idp_times: string | null;
  start_times: string | null;
  is_published?: boolean;
  status: string;
  whatsapp_group_link?: string | null;
  is_slot_list_published?: boolean;
  slot_range_start?: number;
  slot_range_end?: number;
  custom_slot_assignments?: Record<string, number> | null;
  top_teams?: {
    first?: string;
    second?: string;
    third?: string;
    fourth?: string;
  } | null;
  final_points_table_url?: string | null;
  prize_distribution?: {
    first?: number;
    second?: number;
    third?: number;
    fourth?: number;
  } | null;
  slot_list_image_url?: string | null;
  poster_url?: string | null;
  archived_at?: string | null;
};

export type PublicReg = {
  event_id: string;
  team_name: string;
  masked_whatsapp: string;
  status: string;
  created_at: string;
  slot_number?: number | null;
  is_slot_list_published?: boolean;
};

export type FilterKind = "all" | "scrim" | "tournament" | "league";
export type SortMode = "soon" | "prize_desc" | "fee_asc";
