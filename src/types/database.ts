export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      audit_events: {
        Row: {
          action: string
          actor_email: string | null
          actor_name: string | null
          actor_role: string | null
          actor_user_id: string | null
          conversation_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          ip_address: string | null
          metadata: Json
          request_method: string | null
          request_path: string | null
          squad_id: string | null
          status: string
          target_user_id: string | null
          user_agent: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_user_id?: string | null
          conversation_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          ip_address?: string | null
          metadata?: Json
          request_method?: string | null
          request_path?: string | null
          squad_id?: string | null
          status?: string
          target_user_id?: string | null
          user_agent?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_user_id?: string | null
          conversation_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          ip_address?: string | null
          metadata?: Json
          request_method?: string | null
          request_path?: string | null
          squad_id?: string | null
          status?: string
          target_user_id?: string | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_events_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_events_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          avatar_url: string | null
          created_at: string
          default_squad_id: string | null
          id: string
          name: string
          phone: string
          support_account_id: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          default_squad_id?: string | null
          id?: string
          name: string
          phone: string
          support_account_id?: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          default_squad_id?: string | null
          id?: string
          name?: string
          phone?: string
          support_account_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_default_squad_id_fkey"
            columns: ["default_squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_support_account_id_fkey"
            columns: ["support_account_id"]
            isOneToOne: false
            referencedRelation: "support_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          assigned_user_id: string | null
          contact_id: string
          created_at: string
          id: string
          last_inbound_at: string | null
          last_outbound_at: string | null
          squad_id: string
          status: string
          support_account_id: string
          unread_count: number
          updated_at: string
        }
        Insert: {
          assigned_user_id?: string | null
          contact_id: string
          created_at?: string
          id?: string
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          squad_id: string
          status?: string
          support_account_id?: string
          unread_count?: number
          updated_at?: string
        }
        Update: {
          assigned_user_id?: string | null
          contact_id?: string
          created_at?: string
          id?: string
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          squad_id?: string
          status?: string
          support_account_id?: string
          unread_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_assigned_user_id_fkey"
            columns: ["assigned_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_user_preferences: {
        Row: {
          conversation_id: string
          created_at: string
          is_muted: boolean
          is_pinned: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          is_muted?: boolean
          is_pinned?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          is_muted?: boolean
          is_pinned?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_user_preferences_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_user_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      conversation_assignees: {
        Row: {
          assigned_by: string | null
          conversation_id: string
          created_at: string
          user_id: string
        }
        Insert: {
          assigned_by?: string | null
          conversation_id: string
          created_at?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          conversation_id?: string
          created_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_assignees_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "conversation_assignees_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_assignees_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      group_squad_links: {
        Row: {
          contact_id: string
          created_at: string
          id: string
          squad_id: string
        }
        Insert: {
          contact_id: string
          created_at?: string
          id?: string
          squad_id: string
        }
        Update: {
          contact_id?: string
          created_at?: string
          id?: string
          squad_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_squad_links_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_squad_links_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_support_account_id_fkey"
            columns: ["support_account_id"]
            isOneToOne: false
            referencedRelation: "support_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          body_tsv: unknown
          conversation_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          deleted_scope: string | null
          direction: string
          edit_count: number
          edited_at: string | null
          edited_by: string | null
          external_id: string | null
          id: string
          media_type: string | null
          media_url: string | null
          original_body: string | null
          sender_name: string | null
          status: string
          support_account_id: string
        }
        Insert: {
          body: string
          body_tsv?: unknown
          conversation_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deleted_scope?: string | null
          direction: string
          edit_count?: number
          edited_at?: string | null
          edited_by?: string | null
          external_id?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
          original_body?: string | null
          sender_name?: string | null
          status?: string
          support_account_id?: string
        }
        Update: {
          body?: string
          body_tsv?: unknown
          conversation_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deleted_scope?: string | null
          direction?: string
          edit_count?: number
          edited_at?: string | null
          edited_by?: string | null
          external_id?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
          original_body?: string | null
          sender_name?: string | null
          status?: string
          support_account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_support_account_id_fkey"
            columns: ["support_account_id"]
            isOneToOne: false
            referencedRelation: "support_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      support_accounts: {
        Row: {
          channel: string
          connected_phone: string | null
          created_at: string
          default_squad_id: string | null
          id: string
          is_active: boolean
          is_default: boolean
          name: string
          slug: string
          updated_at: string
        }
        Insert: {
          channel?: string
          connected_phone?: string | null
          created_at?: string
          default_squad_id?: string | null
          id: string
          is_active?: boolean
          is_default?: boolean
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          channel?: string
          connected_phone?: string | null
          created_at?: string
          default_squad_id?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_accounts_default_squad_id_fkey"
            columns: ["default_squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string
          id: string
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          full_name: string
          id?: string
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          full_name?: string
          id?: string
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          created_at: string
          id: string
          squad_id: string
          subscription_json: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          squad_id: string
          subscription_json: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          squad_id?: string
          subscription_json?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      sla_group_followups: {
        Row: {
          conversation_id: string
          created_at: string
          id: string
          last_notified_at: string | null
          next_threshold_minutes: number
          notification_count: number
          official_group_contact_id: string
          resolved_at: string | null
          squad_id: string
          tracked_last_inbound_at: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          id?: string
          last_notified_at?: string | null
          next_threshold_minutes: number
          notification_count?: number
          official_group_contact_id: string
          resolved_at?: string | null
          squad_id: string
          tracked_last_inbound_at: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          id?: string
          last_notified_at?: string | null
          next_threshold_minutes?: number
          notification_count?: number
          official_group_contact_id?: string
          resolved_at?: string | null
          squad_id?: string
          tracked_last_inbound_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sla_group_followups_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sla_group_followups_official_group_contact_id_fkey"
            columns: ["official_group_contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sla_group_followups_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      sla_alerts: {
        Row: {
          conversation_id: string
          created_at: string
          id: string
          resolved_at: string | null
          triggered_at: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          id?: string
          resolved_at?: string | null
          triggered_at?: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          id?: string
          resolved_at?: string | null
          triggered_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sla_alerts_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      squad_members: {
        Row: {
          created_at: string
          id: string
          role: string
          squad_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role?: string
          squad_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: string
          squad_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "squad_members_profile_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "squad_members_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      squad_dashboard_settings: {
        Row: {
          created_at: string
          critical_failed_messages: number
          critical_open_per_member: number
          show_agent_ranking: boolean
          show_charts: boolean
          show_open_conversations_card: boolean
          show_response_time_card: boolean
          show_sla_active_card: boolean
          show_sla_triggered_card: boolean
          squad_id: string
          target_first_response_minutes: number
          updated_at: string
          warning_failed_messages: number
          warning_open_per_member: number
        }
        Insert: {
          created_at?: string
          critical_failed_messages?: number
          critical_open_per_member?: number
          show_agent_ranking?: boolean
          show_charts?: boolean
          show_open_conversations_card?: boolean
          show_response_time_card?: boolean
          show_sla_active_card?: boolean
          show_sla_triggered_card?: boolean
          squad_id: string
          target_first_response_minutes?: number
          updated_at?: string
          warning_failed_messages?: number
          warning_open_per_member?: number
        }
        Update: {
          created_at?: string
          critical_failed_messages?: number
          critical_open_per_member?: number
          show_agent_ranking?: boolean
          show_charts?: boolean
          show_open_conversations_card?: boolean
          show_response_time_card?: boolean
          show_sla_active_card?: boolean
          show_sla_triggered_card?: boolean
          squad_id?: string
          target_first_response_minutes?: number
          updated_at?: string
          warning_failed_messages?: number
          warning_open_per_member?: number
        }
        Relationships: [
          {
            foreignKeyName: "squad_dashboard_settings_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: true
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
        ]
      }
      squads: {
        Row: {
          created_at: string
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      system_health: {
        Row: {
          checked_at: string
          id: string
          metadata: Json | null
          service: string
          status: string
        }
        Insert: {
          checked_at?: string
          id?: string
          metadata?: Json | null
          service: string
          status: string
        }
        Update: {
          checked_at?: string
          id?: string
          metadata?: Json | null
          service?: string
          status?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      first_response_time_stats: {
        Args: { p_agent_name?: string; p_period: string; p_squad_id?: string }
        Returns: {
          agent_name: string
          avg_minutes: number
          message_count: number
        }[]
      }
      get_my_profile: {
        Args: never
        Returns: {
          full_name: string
          role: string
        }[]
      }
      get_my_role: { Args: never; Returns: string }
      get_my_squad_ids: { Args: never; Returns: string[] }
      get_sla_candidates: {
        Args: never
        Returns: {
          contact_id: string
          id: string
          last_inbound_at: string
          squad_id: string
        }[]
      }
      get_sla_group_followup_candidates: {
        Args: never
        Returns: {
          contact_id: string
          contact_name: string
          contact_phone: string
          id: string
          last_inbound_at: string
          squad_id: string
          squad_name: string
        }[]
      }
      increment_unread: { Args: { conv_id: string }; Returns: undefined }
      is_admin: { Args: never; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
