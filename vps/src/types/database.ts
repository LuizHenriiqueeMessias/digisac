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
          conversation_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          deleted_scope: string | null
          direction: string
          external_id: string | null
          id: string
          media_type: string | null
          media_url: string | null
          sender_name: string | null
          status: string
          support_account_id: string
        }
        Insert: {
          body: string
          conversation_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deleted_scope?: string | null
          direction: string
          external_id?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
          sender_name?: string | null
          status?: string
          support_account_id?: string
        }
        Update: {
          body?: string
          conversation_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deleted_scope?: string | null
          direction?: string
          external_id?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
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
      outbound_message_jobs: {
        Row: {
          attempts: number
          actor_email: string | null
          actor_name: string | null
          actor_role: string | null
          actor_user_id: string | null
          broadcast_payload: Json
          contact_phone: string
          conversation_id: string
          created_at: string
          external_id: string | null
          id: string
          last_attempt_at: string | null
          last_error: string | null
          last_http_status: number | null
          max_attempts: number
          message_id: string | null
          message_payload: Json
          next_attempt_at: string
          processed_at: string | null
          response_body: Json | null
          squad_id: string | null
          status: string
          support_account_id: string | null
          support_account_slug: string | null
          updated_at: string
          zapi_endpoint_path: string
          zapi_payload: Json
        }
        Insert: {
          attempts?: number
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_user_id?: string | null
          broadcast_payload?: Json
          contact_phone: string
          conversation_id: string
          created_at?: string
          external_id?: string | null
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_http_status?: number | null
          max_attempts?: number
          message_id?: string | null
          message_payload?: Json
          next_attempt_at?: string
          processed_at?: string | null
          response_body?: Json | null
          squad_id?: string | null
          status?: string
          support_account_id?: string | null
          support_account_slug?: string | null
          updated_at?: string
          zapi_endpoint_path: string
          zapi_payload?: Json
        }
        Update: {
          attempts?: number
          actor_email?: string | null
          actor_name?: string | null
          actor_role?: string | null
          actor_user_id?: string | null
          broadcast_payload?: Json
          contact_phone?: string
          conversation_id?: string
          created_at?: string
          external_id?: string | null
          id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_http_status?: number | null
          max_attempts?: number
          message_id?: string | null
          message_payload?: Json
          next_attempt_at?: string
          processed_at?: string | null
          response_body?: Json | null
          squad_id?: string | null
          status?: string
          support_account_id?: string | null
          support_account_slug?: string | null
          updated_at?: string
          zapi_endpoint_path?: string
          zapi_payload?: Json
        }
        Relationships: [
          {
            foreignKeyName: "outbound_message_jobs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outbound_message_jobs_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outbound_message_jobs_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
            referencedRelation: "squads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outbound_message_jobs_support_account_id_fkey"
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
            foreignKeyName: "squad_members_squad_id_fkey"
            columns: ["squad_id"]
            isOneToOne: false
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
      push_subscriptions: {
        Row: {
          created_at: string
          id: string
          squad_id: string
          subscription_json: Json
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          squad_id: string
          subscription_json: Json
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          squad_id?: string
          subscription_json?: Json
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
      get_sla_candidates: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          squad_id: string
          contact_id: string
          last_inbound_at: string
        }[]
      }
      get_sla_group_followup_candidates: {
        Args: Record<PropertyKey, never>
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
