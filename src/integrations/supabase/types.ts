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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      account_balances: {
        Row: {
          active: boolean
          cash_usd: number
          epoch: number
          id: string
          research: boolean
          user_id: string | null
          week_start: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          cash_usd?: number
          epoch?: number
          id?: string
          research?: boolean
          user_id?: string | null
          week_start?: string | null
        }
        Update: {
          active?: boolean
          cash_usd?: number
          epoch?: number
          id?: string
          research?: boolean
          user_id?: string | null
          week_start?: string | null
        }
        Relationships: []
      }
      account_daily_scores: {
        Row: {
          ny_day: string
          pool: string
          scoring_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ny_day: string
          pool: string
          scoring_count?: number
          user_id: string
        }
        Update: {
          ny_day?: string
          pool?: string
          scoring_count?: number
          user_id?: string
        }
        Relationships: []
      }
      account_open_counts: {
        Row: {
          open_count: number
          pool: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          open_count?: number
          pool: string
          user_id: string
        }
        Update: {
          open_count?: number
          pool?: string
          user_id?: string
        }
        Relationships: []
      }
      account_trade_events: {
        Row: {
          at: string
          id: string
          kind: string
          payload: NonNullable<Json>
          trade_id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          kind: string
          payload?: NonNullable<Json>
          trade_id: string
          user_id?: string | null
        }
        Update: {
          at?: string
          id?: string
          kind?: string
          payload?: NonNullable<Json>
          trade_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_trade_events_trade_id_fkey"
            columns: ["trade_id"]
            isOneToOne: false
            referencedRelation: "account_trades"
            referencedColumns: ["id"]
          },
        ]
      }
      account_trades: {
        Row: {
          closed_at: string | null
          entry_fee: number
          entry_price: number
          epoch: number
          event_key: string
          exit_fee: number | null
          exit_price: number | null
          forced_reason: string | null
          id: string
          net_usd: number | null
          opened_at: string
          pool: string
          quantity: number
          research: boolean
          strategy_id: string | null
          symbol: string
          user_id: string | null
          venue: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          entry_fee?: number
          entry_price: number
          epoch?: number
          event_key: string
          exit_fee?: number | null
          exit_price?: number | null
          forced_reason?: string | null
          id?: string
          net_usd?: number | null
          opened_at?: string
          pool: string
          quantity: number
          research?: boolean
          strategy_id?: string | null
          symbol: string
          user_id?: string | null
          venue: string
        }
        Update: {
          closed_at?: string | null
          entry_fee?: number
          entry_price?: number
          epoch?: number
          event_key?: string
          exit_fee?: number | null
          exit_price?: number | null
          forced_reason?: string | null
          id?: string
          net_usd?: number | null
          opened_at?: string
          pool?: string
          quantity?: number
          research?: boolean
          strategy_id?: string | null
          symbol?: string
          user_id?: string | null
          venue?: string
        }
        Relationships: []
      }
      admin_audit: {
        Row: {
          action: string
          actor: string
          at: string
          id: string
          reason: string | null
          target: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor: string
          at?: string
          id?: string
          reason?: string | null
          target?: string | null
        }
        Update: {
          action?: string
          actor?: string
          at?: string
          id?: string
          reason?: string | null
          target?: string | null
        }
        Relationships: []
      }
      agency_plans: {
        Row: {
          created_at: string
          plan: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          plan?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          plan?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      agent_audit_log: {
        Row: {
          actor_address: string | null
          created_at: string
          detail: NonNullable<Json>
          event: string
          id: string
          token_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor_address?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          event: string
          id?: string
          token_id: number
          user_id: string
        }
        Update: {
          actor_address?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          event?: string
          id?: string
          token_id?: number
          user_id?: string
        }
        Relationships: []
      }
      agent_holder_sessions: {
        Row: {
          activated_at: string | null
          agent_name: string
          agent_role: string
          binding_id: string
          commissioned_at: string | null
          created_at: string
          holder_address: string
          id: string
          model_id: string
          permissions: NonNullable<Json>
          personality: string
          status: string
          suspended_at: string | null
          suspended_reason: string | null
          token_id: number
          trading_commissioned: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          agent_name: string
          agent_role: string
          binding_id: string
          commissioned_at?: string | null
          created_at?: string
          holder_address: string
          id?: string
          model_id: string
          permissions?: NonNullable<Json>
          personality?: string
          status?: string
          suspended_at?: string | null
          suspended_reason?: string | null
          token_id: number
          trading_commissioned?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          activated_at?: string | null
          agent_name?: string
          agent_role?: string
          binding_id?: string
          commissioned_at?: string | null
          created_at?: string
          holder_address?: string
          id?: string
          model_id?: string
          permissions?: NonNullable<Json>
          personality?: string
          status?: string
          suspended_at?: string | null
          suspended_reason?: string | null
          token_id?: number
          trading_commissioned?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_holder_sessions_binding_id_fkey"
            columns: ["binding_id"]
            isOneToOne: true
            referencedRelation: "nft_agent_bindings"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_ownership_watch: {
        Row: {
          override_live: boolean
          owner_address: string
          rank: string
          read_at: string
          token_id: number
          training_epoch: number
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          override_live?: boolean
          owner_address: string
          rank?: string
          read_at?: string
          token_id: number
          training_epoch?: number
          user_id?: string | null
        }
        Update: {
          override_live?: boolean
          owner_address?: string
          rank?: string
          read_at?: string
          token_id?: number
          training_epoch?: number
          user_id?: string | null
        }
        Relationships: []
      }
      agent_promotion_paid: {
        Row: {
          at: string
          id: string
          rank: string
          status: string
          token_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          rank: string
          status: string
          token_id: number
          user_id: string
        }
        Update: {
          at?: string
          id?: string
          rank?: string
          status?: string
          token_id?: number
          user_id?: string
        }
        Relationships: []
      }
      agent_transfer_reviews: {
        Row: {
          at: string
          id: string
          next_address: string
          previous_address: string | null
          reason: string
          status: string
          token_id: number
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          next_address: string
          previous_address?: string | null
          reason: string
          status?: string
          token_id: number
          user_id?: string | null
        }
        Update: {
          at?: string
          id?: string
          next_address?: string
          previous_address?: string | null
          reason?: string
          status?: string
          token_id?: number
          user_id?: string | null
        }
        Relationships: []
      }
      ai_model_checks: {
        Row: {
          active_model: string
          catalog: NonNullable<Json>
          checked_at: string
          configured_model: string
          configured_served: boolean | null
          error: string | null
          id: string
          latest_model: string | null
        }
        ComputedFields: never
        Insert: {
          active_model: string
          catalog?: NonNullable<Json>
          checked_at?: string
          configured_model: string
          configured_served?: boolean | null
          error?: string | null
          id?: string
          latest_model?: string | null
        }
        Update: {
          active_model?: string
          catalog?: NonNullable<Json>
          checked_at?: string
          configured_model?: string
          configured_served?: boolean | null
          error?: string | null
          id?: string
          latest_model?: string | null
        }
        Relationships: []
      }
      app_controls: {
        Row: {
          active: boolean
          key: string
          reason: string
          set_by: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          key: string
          reason?: string
          set_by?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          key?: string
          reason?: string
          set_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      artwork_settings: {
        Row: {
          created_at: string
          enabled: boolean
          key: string
          size: number
          updated_at: string
          visibility: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          key?: string
          size?: number
          updated_at?: string
          visibility?: number
        }
        Update: {
          created_at?: string
          enabled?: boolean
          key?: string
          size?: number
          updated_at?: string
          visibility?: number
        }
        Relationships: []
      }
      assignments: {
        Row: {
          active: boolean
          created_at: string
          id: string
          job: string
          mode: string
          paper_strategy_id: string | null
          paper_strategy_selected_at: string | null
          paper_strategy_snapshot: Json | null
          schedule_enabled: boolean
          schedule_interval_minutes: number | null
          schedule_last_run_at: string | null
          schedule_reason: string | null
          schedule_status: string
          style_rules: Json | null
          temp_id: number
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          job: string
          mode?: string
          paper_strategy_id?: string | null
          paper_strategy_selected_at?: string | null
          paper_strategy_snapshot?: Json | null
          schedule_enabled?: boolean
          schedule_interval_minutes?: number | null
          schedule_last_run_at?: string | null
          schedule_reason?: string | null
          schedule_status?: string
          style_rules?: Json | null
          temp_id: number
          user_id: string
          venue?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          job?: string
          mode?: string
          paper_strategy_id?: string | null
          paper_strategy_selected_at?: string | null
          paper_strategy_snapshot?: Json | null
          schedule_enabled?: boolean
          schedule_interval_minutes?: number | null
          schedule_last_run_at?: string | null
          schedule_reason?: string | null
          schedule_status?: string
          style_rules?: Json | null
          temp_id?: number
          user_id?: string
          venue?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_paper_strategy_id_fkey"
            columns: ["paper_strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_settings: {
        Row: {
          created_at: string
          enabled: boolean
          interval_minutes: number
          last_run_at: string | null
          mode: string
          run_lease_token: string | null
          run_lease_until: string | null
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          interval_minutes?: number
          last_run_at?: string | null
          mode?: string
          run_lease_token?: string | null
          run_lease_until?: string | null
          user_id: string
          venue?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          interval_minutes?: number
          last_run_at?: string | null
          mode?: string
          run_lease_token?: string | null
          run_lease_until?: string | null
          user_id?: string
          venue?: string
        }
        Relationships: []
      }
      backtests: {
        Row: {
          candles_from: string | null
          candles_to: string | null
          computed_at: string
          id: string
          kind: string
          params: NonNullable<Json>
          params_hash: string
          result: NonNullable<Json>
          scope: string
        }
        ComputedFields: never
        Insert: {
          candles_from?: string | null
          candles_to?: string | null
          computed_at?: string
          id?: string
          kind: string
          params: NonNullable<Json>
          params_hash: string
          result: NonNullable<Json>
          scope: string
        }
        Update: {
          candles_from?: string | null
          candles_to?: string | null
          computed_at?: string
          id?: string
          kind?: string
          params?: NonNullable<Json>
          params_hash?: string
          result?: NonNullable<Json>
          scope?: string
        }
        Relationships: []
      }
      book_depth_snapshots: {
        Row: {
          asset: string
          captured_at: string
          id: string
          mid: number | null
          pair: string
          payload: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          asset: string
          captured_at?: string
          id?: string
          mid?: number | null
          pair: string
          payload?: NonNullable<Json>
        }
        Update: {
          asset?: string
          captured_at?: string
          id?: string
          mid?: number | null
          pair?: string
          payload?: NonNullable<Json>
        }
        Relationships: []
      }
      candle_backfill: {
        Row: {
          c: number | null
          cursor: string
          empty_periods: number
          exhausted: boolean
          h: number | null
          interval_minutes: number
          l: number | null
          o: number | null
          pair: string
          period_start: string
          pv: number
          trades: number
          updated_at: string
          v: number
        }
        ComputedFields: never
        Insert: {
          c?: number | null
          cursor: string
          empty_periods?: number
          exhausted?: boolean
          h?: number | null
          interval_minutes: number
          l?: number | null
          o?: number | null
          pair: string
          period_start: string
          pv?: number
          trades?: number
          updated_at?: string
          v?: number
        }
        Update: {
          c?: number | null
          cursor?: string
          empty_periods?: number
          exhausted?: boolean
          h?: number | null
          interval_minutes?: number
          l?: number | null
          o?: number | null
          pair?: string
          period_start?: string
          pv?: number
          trades?: number
          updated_at?: string
          v?: number
        }
        Relationships: []
      }
      candles: {
        Row: {
          close: number
          high: number
          interval_minutes: number
          low: number
          open: number
          open_time: string
          pair: string
          source: string
          trades: number | null
          updated_at: string
          volume: number
          vwap: number | null
        }
        ComputedFields: never
        Insert: {
          close: number
          high: number
          interval_minutes: number
          low: number
          open: number
          open_time: string
          pair: string
          source?: string
          trades?: number | null
          updated_at?: string
          volume: number
          vwap?: number | null
        }
        Update: {
          close?: number
          high?: number
          interval_minutes?: number
          low?: number
          open?: number
          open_time?: string
          pair?: string
          source?: string
          trades?: number | null
          updated_at?: string
          volume?: number
          vwap?: number | null
        }
        Relationships: []
      }
      category_health_reports: {
        Row: {
          category: string
          id: string
          numbers: NonNullable<Json>
          reasons: NonNullable<Json>
          run_at: string
          status: string
          strategy_name: string
          strategy_ref: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          id?: string
          numbers?: NonNullable<Json>
          reasons?: NonNullable<Json>
          run_at?: string
          status: string
          strategy_name: string
          strategy_ref: string
          user_id: string
        }
        Update: {
          category?: string
          id?: string
          numbers?: NonNullable<Json>
          reasons?: NonNullable<Json>
          run_at?: string
          status?: string
          strategy_name?: string
          strategy_ref?: string
          user_id?: string
        }
        Relationships: []
      }
      champion_titles: {
        Row: {
          at: string
          id: string
          period_start: string
          points: number
          pool: string
          research: boolean
          title: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          period_start: string
          points: number
          pool: string
          research?: boolean
          title: string
          user_id?: string | null
        }
        Update: {
          at?: string
          id?: string
          period_start?: string
          points?: number
          pool?: string
          research?: boolean
          title?: string
          user_id?: string | null
        }
        Relationships: []
      }
      cme_gaps: {
        Row: {
          fill_status: string
          high: number
          id: string
          low: number
          open_date: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          fill_status: string
          high: number
          id: string
          low: number
          open_date: string
          updated_at?: string
        }
        Update: {
          fill_status?: string
          high?: number
          id?: string
          low?: number
          open_date?: string
          updated_at?: string
        }
        Relationships: []
      }
      collection_floor_points: {
        Row: {
          at: string
          price: number
          slug: string
          source: string
          symbol: string | null
          usd: number | null
        }
        ComputedFields: never
        Insert: {
          at: string
          price: number
          slug: string
          source?: string
          symbol?: string | null
          usd?: number | null
        }
        Update: {
          at?: string
          price?: number
          slug?: string
          source?: string
          symbol?: string | null
          usd?: number | null
        }
        Relationships: []
      }
      collection_market_sales: {
        Row: {
          chain: string
          id: string
          order_hash: string
          price_amount: number
          price_symbol: string
          quantity: number
          recorded_at: string
          slug: string
          sold_at: string
          source: string
          token_id: string
          tx_hash: string
          usd_value: number | null
        }
        ComputedFields: never
        Insert: {
          chain: string
          id?: string
          order_hash?: string
          price_amount: number
          price_symbol: string
          quantity?: number
          recorded_at?: string
          slug: string
          sold_at: string
          source?: string
          token_id?: string
          tx_hash: string
          usd_value?: number | null
        }
        Update: {
          chain?: string
          id?: string
          order_hash?: string
          price_amount?: number
          price_symbol?: string
          quantity?: number
          recorded_at?: string
          slug?: string
          sold_at?: string
          source?: string
          token_id?: string
          tx_hash?: string
          usd_value?: number | null
        }
        Relationships: []
      }
      collection_market_snapshots: {
        Row: {
          floor_price: number | null
          floor_symbol: string | null
          floor_usd: number | null
          id: string
          intervals: NonNullable<Json>
          listed_count: number | null
          num_owners: number | null
          opensea_url: string | null
          slug: string
          taken_at: string
          total_sales: number | null
          total_volume: number | null
          volume_symbol: string | null
        }
        ComputedFields: never
        Insert: {
          floor_price?: number | null
          floor_symbol?: string | null
          floor_usd?: number | null
          id?: string
          intervals?: NonNullable<Json>
          listed_count?: number | null
          num_owners?: number | null
          opensea_url?: string | null
          slug: string
          taken_at?: string
          total_sales?: number | null
          total_volume?: number | null
          volume_symbol?: string | null
        }
        Update: {
          floor_price?: number | null
          floor_symbol?: string | null
          floor_usd?: number | null
          id?: string
          intervals?: NonNullable<Json>
          listed_count?: number | null
          num_owners?: number | null
          opensea_url?: string | null
          slug?: string
          taken_at?: string
          total_sales?: number | null
          total_volume?: number | null
          volume_symbol?: string | null
        }
        Relationships: []
      }
      cot_readings: {
        Row: {
          asset: string
          net_managed: number
          open_interest: number | null
          report_date: string
        }
        ComputedFields: never
        Insert: {
          asset: string
          net_managed: number
          open_interest?: number | null
          report_date: string
        }
        Update: {
          asset?: string
          net_managed?: number
          open_interest?: number | null
          report_date?: string
        }
        Relationships: []
      }
      dealer_gamma_snapshots: {
        Row: {
          call_wall: number | null
          created_at: string
          currency: string
          gross_gex: number
          id: string
          index_price: number
          instruments: number
          levels: NonNullable<Json>
          method: NonNullable<Json>
          observed_at: string
          put_wall: number | null
          total_gex: number
          zero_gamma: number | null
        }
        ComputedFields: never
        Insert: {
          call_wall?: number | null
          created_at?: string
          currency: string
          gross_gex: number
          id?: string
          index_price: number
          instruments?: number
          levels?: NonNullable<Json>
          method?: NonNullable<Json>
          observed_at: string
          put_wall?: number | null
          total_gex: number
          zero_gamma?: number | null
        }
        Update: {
          call_wall?: number | null
          created_at?: string
          currency?: string
          gross_gex?: number
          id?: string
          index_price?: number
          instruments?: number
          levels?: NonNullable<Json>
          method?: NonNullable<Json>
          observed_at?: string
          put_wall?: number | null
          total_gex?: number
          zero_gamma?: number | null
        }
        Relationships: []
      }
      employment_events: {
        Row: {
          at: string
          id: string
          payload: NonNullable<Json>
          temp_id: number
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          payload: NonNullable<Json>
          temp_id: number
          type: string
          user_id: string
        }
        Update: {
          at?: string
          id?: string
          payload?: NonNullable<Json>
          temp_id?: number
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      equity_conditions: {
        Row: {
          asset: string
          confidence: string
          created_at: string
          entry_idea: string | null
          id: string
          indicators: NonNullable<Json>
          invalidation: number | null
          lean: string
          price: number | null
          reason: string
          run_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          asset: string
          confidence: string
          created_at?: string
          entry_idea?: string | null
          id?: string
          indicators?: NonNullable<Json>
          invalidation?: number | null
          lean: string
          price?: number | null
          reason: string
          run_id: string
          venue?: string
        }
        Update: {
          asset?: string
          confidence?: string
          created_at?: string
          entry_idea?: string | null
          id?: string
          indicators?: NonNullable<Json>
          invalidation?: number | null
          lean?: string
          price?: number | null
          reason?: string
          run_id?: string
          venue?: string
        }
        Relationships: []
      }
      event_edge_settings: {
        Row: {
          params: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          params?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          params?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      flow_bars: {
        Row: {
          buy_notional: number
          buy_volume: number
          close: number
          high: number
          large_notional: number | null
          last_trade_id: number
          low: number
          open: number
          open_time: string
          pair: string
          sell_notional: number
          sell_volume: number
          source: string
          trades: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          buy_notional?: number
          buy_volume?: number
          close: number
          high: number
          large_notional?: number | null
          last_trade_id?: number
          low: number
          open: number
          open_time: string
          pair: string
          sell_notional?: number
          sell_volume?: number
          source?: string
          trades?: number
          updated_at?: string
        }
        Update: {
          buy_notional?: number
          buy_volume?: number
          close?: number
          high?: number
          large_notional?: number | null
          last_trade_id?: number
          low?: number
          open?: number
          open_time?: string
          pair?: string
          sell_notional?: number
          sell_volume?: number
          source?: string
          trades?: number
          updated_at?: string
        }
        Relationships: []
      }
      flow_cursors: {
        Row: {
          cursor: string
          done: boolean
          inception_at: string | null
          lane: string
          lease_until: string | null
          pair: string
          started_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cursor: string
          done?: boolean
          inception_at?: string | null
          lane: string
          lease_until?: string | null
          pair: string
          started_at?: string
          updated_at?: string
        }
        Update: {
          cursor?: string
          done?: boolean
          inception_at?: string | null
          lane?: string
          lease_until?: string | null
          pair?: string
          started_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      grok_relay_messages: {
        Row: {
          approval_note: string | null
          body: string
          created_at: string
          cycle_id: string | null
          id: number
          kind: string
          reply_to: number | null
          request_id: string | null
          sender: string
          thread: string
        }
        ComputedFields: never
        Insert: {
          approval_note?: string | null
          body: string
          created_at?: string
          cycle_id?: string | null
          id?: never
          kind?: string
          reply_to?: number | null
          request_id?: string | null
          sender: string
          thread?: string
        }
        Update: {
          approval_note?: string | null
          body?: string
          created_at?: string
          cycle_id?: string | null
          id?: never
          kind?: string
          reply_to?: number | null
          request_id?: string | null
          sender?: string
          thread?: string
        }
        Relationships: [
          {
            foreignKeyName: "grok_relay_messages_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "think_tank_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grok_relay_messages_reply_to_fkey"
            columns: ["reply_to"]
            isOneToOne: true
            referencedRelation: "grok_relay_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      grok_relay_work_leases: {
        Row: {
          lease_until: string
          message_id: number
        }
        ComputedFields: never
        Insert: {
          lease_until: string
          message_id: number
        }
        Update: {
          lease_until?: string
          message_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "grok_relay_work_leases_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "grok_relay_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      hedge_point_state: {
        Row: {
          cooldown_until: string | null
          entry_key: string | null
          last_bar_at: string | null
          last_reason: string | null
          mode: string
          pair: string
          position_id: string | null
          setup: Json | null
          state: string
          strategy_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cooldown_until?: string | null
          entry_key?: string | null
          last_bar_at?: string | null
          last_reason?: string | null
          mode: string
          pair: string
          position_id?: string | null
          setup?: Json | null
          state?: string
          strategy_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cooldown_until?: string | null
          entry_key?: string | null
          last_bar_at?: string | null
          last_reason?: string | null
          mode?: string
          pair?: string
          position_id?: string | null
          setup?: Json | null
          state?: string
          strategy_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      help_desk_limits: {
        Row: {
          identity_hash: string
          message_count: number
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          identity_hash: string
          message_count?: number
          updated_at?: string
          window_start?: string
        }
        Update: {
          identity_hash?: string
          message_count?: number
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      holder_balance_confirmations: {
        Row: {
          balance: NonNullable<Json>
          confirmed_at: string
          id: string
          read_at: string
          user_id: string
          venue: string
          wallet_address: string
        }
        ComputedFields: never
        Insert: {
          balance: NonNullable<Json>
          confirmed_at?: string
          id?: string
          read_at: string
          user_id: string
          venue: string
          wallet_address: string
        }
        Update: {
          balance?: NonNullable<Json>
          confirmed_at?: string
          id?: string
          read_at?: string
          user_id?: string
          venue?: string
          wallet_address?: string
        }
        Relationships: [
          {
            foreignKeyName: "holder_balance_confirmations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      holder_liquidation_queue: {
        Row: {
          attempts: number
          epoch: number
          id: string
          preview_only: boolean
          reason: string
          retry_at: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          epoch: number
          id?: string
          preview_only?: boolean
          reason?: string
          retry_at?: string
          status?: string
          user_id: string
        }
        Update: {
          attempts?: number
          epoch?: number
          id?: string
          preview_only?: boolean
          reason?: string
          retry_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      holder_ownership_state: {
        Row: {
          epoch: number
          held_count: number | null
          live_approved: boolean
          live_unlock: boolean
          read_at: string | null
          source: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          epoch?: number
          held_count?: number | null
          live_approved?: boolean
          live_unlock?: boolean
          read_at?: string | null
          source?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          epoch?: number
          held_count?: number | null
          live_approved?: boolean
          live_unlock?: boolean
          read_at?: string | null
          source?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      holder_strategy_setups: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          id: string
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          config: NonNullable<Json>
          created_at?: string
          id?: string
          source: string
          user_id: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          id?: string
          source?: string
          user_id?: string
        }
        Relationships: []
      }
      holder_tutorial_progress: {
        Row: {
          dismissed_at: string | null
          mode: string
          step: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          dismissed_at?: string | null
          mode?: string
          step?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          dismissed_at?: string | null
          mode?: string
          step?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "holder_tutorial_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      implementation_directives: {
        Row: {
          attempts: number
          body: string
          commit_sha: string | null
          created_at: string
          id: number
          implemented_at: string | null
          last_error: string | null
          last_notified_at: string | null
          last_notify_attempt_at: string | null
          notify_attempts: number
          picked_up_at: string | null
          request_id: string
          source_message_id: number
          status: string
          thread: string
          title: string | null
          updated_at: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          body: string
          commit_sha?: string | null
          created_at?: string
          id?: never
          implemented_at?: string | null
          last_error?: string | null
          last_notified_at?: string | null
          last_notify_attempt_at?: string | null
          notify_attempts?: number
          picked_up_at?: string | null
          request_id: string
          source_message_id: number
          status?: string
          thread?: string
          title?: string | null
          updated_at?: string
          verified_at?: string | null
        }
        Update: {
          attempts?: number
          body?: string
          commit_sha?: string | null
          created_at?: string
          id?: never
          implemented_at?: string | null
          last_error?: string | null
          last_notified_at?: string | null
          last_notify_attempt_at?: string | null
          notify_attempts?: number
          picked_up_at?: string | null
          request_id?: string
          source_message_id?: number
          status?: string
          thread?: string
          title?: string | null
          updated_at?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      intern_feed_reports: {
        Row: {
          assets: NonNullable<Json>
          created_at: string
          errors: NonNullable<Json>
          flagged: number
          fresh: number
          id: string
          run_id: string
          summary: string
          total: number
          unavailable: number
          updated_at: string
          venue: string
          withheld: number
        }
        ComputedFields: never
        Insert: {
          assets?: NonNullable<Json>
          created_at?: string
          errors?: NonNullable<Json>
          flagged?: number
          fresh?: number
          id?: string
          run_id: string
          summary?: string
          total?: number
          unavailable?: number
          updated_at?: string
          venue: string
          withheld?: number
        }
        Update: {
          assets?: NonNullable<Json>
          created_at?: string
          errors?: NonNullable<Json>
          flagged?: number
          fresh?: number
          id?: string
          run_id?: string
          summary?: string
          total?: number
          unavailable?: number
          updated_at?: string
          venue?: string
          withheld?: number
        }
        Relationships: []
      }
      kalshi_credentials: {
        Row: {
          account_label: string
          created_at: string
          key_id: string
          key_type: string
          perps_enabled: boolean | null
          private_key_enc: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_label?: string
          created_at?: string
          key_id: string
          key_type: string
          perps_enabled?: boolean | null
          private_key_enc: string
          user_id: string
        }
        Update: {
          account_label?: string
          created_at?: string
          key_id?: string
          key_type?: string
          perps_enabled?: boolean | null
          private_key_enc?: string
          user_id?: string
        }
        Relationships: []
      }
      kalshi_history_cursors: {
        Row: {
          done: boolean
          misses: number
          newest_tried: string | null
          oldest_tried: string | null
          series: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          done?: boolean
          misses?: number
          newest_tried?: string | null
          oldest_tried?: string | null
          series: string
          updated_at?: string
        }
        Update: {
          done?: boolean
          misses?: number
          newest_tried?: string | null
          oldest_tried?: string | null
          series?: string
          updated_at?: string
        }
        Relationships: []
      }
      kalshi_settled_markets: {
        Row: {
          asset: string
          cap_strike: number | null
          close_time: string
          event_ticker: string
          expiration_value: number | null
          fee_multiplier: number
          fetched_at: string
          floor_strike: number | null
          quotes: NonNullable<Json>
          result: string
          series: string
          strike_type: string
          ticker: string
        }
        ComputedFields: never
        Insert: {
          asset: string
          cap_strike?: number | null
          close_time: string
          event_ticker: string
          expiration_value?: number | null
          fee_multiplier?: number
          fetched_at?: string
          floor_strike?: number | null
          quotes?: NonNullable<Json>
          result: string
          series: string
          strike_type: string
          ticker: string
        }
        Update: {
          asset?: string
          cap_strike?: number | null
          close_time?: string
          event_ticker?: string
          expiration_value?: number | null
          fee_multiplier?: number
          fetched_at?: string
          floor_strike?: number | null
          quotes?: NonNullable<Json>
          result?: string
          series?: string
          strike_type?: string
          ticker?: string
        }
        Relationships: []
      }
      kill_switch_runs: {
        Row: {
          finished_at: string | null
          id: string
          overall: string | null
          started_at: string
          user_id: string
          venues: NonNullable<Json>
          via: string
        }
        ComputedFields: never
        Insert: {
          finished_at?: string | null
          id?: string
          overall?: string | null
          started_at?: string
          user_id: string
          venues?: NonNullable<Json>
          via: string
        }
        Update: {
          finished_at?: string | null
          id?: string
          overall?: string | null
          started_at?: string
          user_id?: string
          venues?: NonNullable<Json>
          via?: string
        }
        Relationships: []
      }
      kraken_book_cache: {
        Row: {
          book: Json | null
          lease_until: string | null
          read_at: string | null
          scope: string
        }
        ComputedFields: never
        Insert: {
          book?: Json | null
          lease_until?: string | null
          read_at?: string | null
          scope: string
        }
        Update: {
          book?: Json | null
          lease_until?: string | null
          read_at?: string | null
          scope?: string
        }
        Relationships: []
      }
      kraken_credentials: {
        Row: {
          account_label: string
          api_key: string | null
          api_secret_enc: string | null
          can_trade: boolean
          connection: string
          created_at: string
          oauth_access_enc: string | null
          oauth_expires_at: string | null
          oauth_refresh_enc: string | null
          pair_allowlist: string[] | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_label: string
          api_key?: string | null
          api_secret_enc?: string | null
          can_trade?: boolean
          connection?: string
          created_at?: string
          oauth_access_enc?: string | null
          oauth_expires_at?: string | null
          oauth_refresh_enc?: string | null
          pair_allowlist?: string[] | null
          user_id: string
        }
        Update: {
          account_label?: string
          api_key?: string | null
          api_secret_enc?: string | null
          can_trade?: boolean
          connection?: string
          created_at?: string
          oauth_access_enc?: string | null
          oauth_expires_at?: string | null
          oauth_refresh_enc?: string | null
          pair_allowlist?: string[] | null
          user_id?: string
        }
        Relationships: []
      }
      kraken_fee_tiers: {
        Row: {
          maker_pct: NonNullable<Json>
          read_at: string
          taker_pct: NonNullable<Json>
          user_id: string
          volume_30d: number | null
        }
        ComputedFields: never
        Insert: {
          maker_pct?: NonNullable<Json>
          read_at?: string
          taker_pct?: NonNullable<Json>
          user_id: string
          volume_30d?: number | null
        }
        Update: {
          maker_pct?: NonNullable<Json>
          read_at?: string
          taker_pct?: NonNullable<Json>
          user_id?: string
          volume_30d?: number | null
        }
        Relationships: []
      }
      learning_records: {
        Row: {
          body: string
          changes_gate: boolean
          finding_key: string
          id: string
          layer: string
          recorded_at: string
          role: string
          version: number
        }
        ComputedFields: never
        Insert: {
          body: string
          changes_gate?: boolean
          finding_key: string
          id?: string
          layer: string
          recorded_at?: string
          role: string
          version: number
        }
        Update: {
          body?: string
          changes_gate?: boolean
          finding_key?: string
          id?: string
          layer?: string
          recorded_at?: string
          role?: string
          version?: number
        }
        Relationships: []
      }
      live_trade_setups: {
        Row: {
          allowed: boolean
          blocked_reasons: string[]
          chain: string | null
          country: string | null
          created_at: string
          id: string
          leverage: number
          live_mode: string
          live_xp: number
          placed: boolean
          route: string
          token_id: number | null
          trading_type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          allowed: boolean
          blocked_reasons?: string[]
          chain?: string | null
          country?: string | null
          created_at?: string
          id?: string
          leverage: number
          live_mode: string
          live_xp?: number
          placed?: boolean
          route: string
          token_id?: number | null
          trading_type?: string | null
          user_id: string
        }
        Update: {
          allowed?: boolean
          blocked_reasons?: string[]
          chain?: string | null
          country?: string | null
          created_at?: string
          id?: string
          leverage?: number
          live_mode?: string
          live_xp?: number
          placed?: boolean
          route?: string
          token_id?: number | null
          trading_type?: string | null
          user_id?: string
        }
        Relationships: []
      }
      mail_test_limits: {
        Row: {
          key_hash: string
          sent_count: number
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          key_hash: string
          sent_count?: number
          updated_at?: string
          window_start?: string
        }
        Update: {
          key_hash?: string
          sent_count?: number
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      market_conditions: {
        Row: {
          asset: string
          confidence: string
          created_at: string
          entry_idea: string | null
          id: string
          indicators: NonNullable<Json>
          invalidation: number | null
          lean: string
          price: number | null
          reason: string
          run_id: string
        }
        ComputedFields: never
        Insert: {
          asset: string
          confidence: string
          created_at?: string
          entry_idea?: string | null
          id?: string
          indicators?: NonNullable<Json>
          invalidation?: number | null
          lean: string
          price?: number | null
          reason?: string
          run_id: string
        }
        Update: {
          asset?: string
          confidence?: string
          created_at?: string
          entry_idea?: string | null
          id?: string
          indicators?: NonNullable<Json>
          invalidation?: number | null
          lean?: string
          price?: number | null
          reason?: string
          run_id?: string
        }
        Relationships: []
      }
      market_data_snapshots: {
        Row: {
          ask: number | null
          asset: string
          bid: number | null
          captured_at: string
          id: string
          pair: string
          payload: NonNullable<Json>
          price: number | null
          run_id: string
          spread_pct: number | null
        }
        ComputedFields: never
        Insert: {
          ask?: number | null
          asset: string
          bid?: number | null
          captured_at?: string
          id?: string
          pair: string
          payload?: NonNullable<Json>
          price?: number | null
          run_id: string
          spread_pct?: number | null
        }
        Update: {
          ask?: number | null
          asset?: string
          bid?: number | null
          captured_at?: string
          id?: string
          pair?: string
          payload?: NonNullable<Json>
          price?: number | null
          run_id?: string
          spread_pct?: number | null
        }
        Relationships: []
      }
      market_snapshots: {
        Row: {
          at: string
          condition_id: string | null
          id: string
          market_id: string
          model_yes_cents: number | null
          question: string
          sigma: number | null
          source: string
          spot: number | null
          token_id: string | null
          user_id: string
          venue_yes_cents: number | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          condition_id?: string | null
          id?: string
          market_id: string
          model_yes_cents?: number | null
          question: string
          sigma?: number | null
          source?: string
          spot?: number | null
          token_id?: string | null
          user_id: string
          venue_yes_cents?: number | null
        }
        Update: {
          at?: string
          condition_id?: string | null
          id?: string
          market_id?: string
          model_yes_cents?: number | null
          question?: string
          sigma?: number | null
          source?: string
          spot?: number | null
          token_id?: string | null
          user_id?: string
          venue_yes_cents?: number | null
        }
        Relationships: []
      }
      nft_agent_bindings: {
        Row: {
          agent_id: number
          agent_uri: string
          id: string
          owner_address: string
          registered_at: string
          registered_via: string
          superseded_at: string | null
          superseded_reason: string | null
          token_id: number
          tx_hash: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id: number
          agent_uri: string
          id?: string
          owner_address: string
          registered_at?: string
          registered_via?: string
          superseded_at?: string | null
          superseded_reason?: string | null
          token_id: number
          tx_hash: string
          user_id: string
        }
        Update: {
          agent_id?: number
          agent_uri?: string
          id?: string
          owner_address?: string
          registered_at?: string
          registered_via?: string
          superseded_at?: string | null
          superseded_reason?: string | null
          token_id?: number
          tx_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_prefs: {
        Row: {
          proposals_email: boolean
          proposals_push: boolean
          show_floating_button: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          proposals_email?: boolean
          proposals_push?: boolean
          show_floating_button?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          proposals_email?: boolean
          proposals_push?: boolean
          show_floating_button?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string
          created_at: string
          dedupe_key: string
          deleted_at: string | null
          id: string
          kind: string
          link: string | null
          read_at: string | null
          severity: string
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          created_at?: string
          dedupe_key: string
          deleted_at?: string | null
          id?: string
          kind: string
          link?: string | null
          read_at?: string | null
          severity: string
          title: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          dedupe_key?: string
          deleted_at?: string | null
          id?: string
          kind?: string
          link?: string | null
          read_at?: string | null
          severity?: string
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      order_decision_leases: {
        Row: {
          expires_at: string
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          token: string
          user_id: string
        }
        Update: {
          expires_at?: string
          token?: string
          user_id?: string
        }
        Relationships: []
      }
      owner_points_ledger: {
        Row: {
          at: string
          epoch: number
          event_key: string
          id: string
          points: number
          pool: string
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          epoch: number
          event_key: string
          id?: string
          points: number
          pool: string
          reason: string
          user_id: string
        }
        Update: {
          at?: string
          epoch?: number
          event_key?: string
          id?: string
          points?: number
          pool?: string
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      pair_spread_history: {
        Row: {
          asset: string
          captured_at: string
          id: string
          spread_pct: number
        }
        ComputedFields: never
        Insert: {
          asset: string
          captured_at?: string
          id?: string
          spread_pct: number
        }
        Update: {
          asset?: string
          captured_at?: string
          id?: string
          spread_pct?: number
        }
        Relationships: []
      }
      paper_accounts: {
        Row: {
          created_at: string
          last_kalshi_at: string | null
          last_recheck_at: string | null
          last_retune_at: string | null
          last_tick_at: string | null
          reserve_usd: number
          started_at: string
          starting_usd: number
          tick_lease_until: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          last_kalshi_at?: string | null
          last_recheck_at?: string | null
          last_retune_at?: string | null
          last_tick_at?: string | null
          reserve_usd?: number
          started_at?: string
          starting_usd?: number
          tick_lease_until?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          last_kalshi_at?: string | null
          last_recheck_at?: string | null
          last_retune_at?: string | null
          last_tick_at?: string | null
          reserve_usd?: number
          started_at?: string
          starting_usd?: number
          tick_lease_until?: string | null
          user_id?: string
        }
        Relationships: []
      }
      paper_tournament_candidates: {
        Row: {
          budget_usd: number
          category: string
          config: NonNullable<Json>
          config_key: string
          created_at: string
          id: string
          initial_budget_usd: number
          name: string
          origin: string
          playbook_entry_id: string | null
          replaced_by: string | null
          replaces: string | null
          retired_at: string | null
          retired_reason: string | null
          slot: string
          source_ref: string | null
          stake_usd: number
          started_at: string
          state: NonNullable<Json>
          status: string
          strategy: string
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          budget_usd: number
          category: string
          config: NonNullable<Json>
          config_key: string
          created_at?: string
          id?: string
          initial_budget_usd: number
          name: string
          origin: string
          playbook_entry_id?: string | null
          replaced_by?: string | null
          replaces?: string | null
          retired_at?: string | null
          retired_reason?: string | null
          slot: string
          source_ref?: string | null
          stake_usd: number
          started_at?: string
          state?: NonNullable<Json>
          status?: string
          strategy: string
          user_id: string
          venue: string
        }
        Update: {
          budget_usd?: number
          category?: string
          config?: NonNullable<Json>
          config_key?: string
          created_at?: string
          id?: string
          initial_budget_usd?: number
          name?: string
          origin?: string
          playbook_entry_id?: string | null
          replaced_by?: string | null
          replaces?: string | null
          retired_at?: string | null
          retired_reason?: string | null
          slot?: string
          source_ref?: string | null
          stake_usd?: number
          started_at?: string
          state?: NonNullable<Json>
          status?: string
          strategy?: string
          user_id?: string
          venue?: string
        }
        Relationships: []
      }
      paper_tournament_log: {
        Row: {
          at: string
          candidate_id: string | null
          data: NonNullable<Json>
          detail: string
          id: string
          kind: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          candidate_id?: string | null
          data?: NonNullable<Json>
          detail: string
          id?: string
          kind: string
          user_id: string
        }
        Update: {
          at?: string
          candidate_id?: string | null
          data?: NonNullable<Json>
          detail?: string
          id?: string
          kind?: string
          user_id?: string
        }
        Relationships: []
      }
      paper_tournament_trades: {
        Row: {
          cancel_at: string | null
          candidate_id: string
          checked_through: string | null
          closed_at: string | null
          closes_at: string | null
          cost_usd: number | null
          created_at: string
          entry_fee_usd: number | null
          entry_fill: Json | null
          entry_price: number | null
          exit_fee_usd: number | null
          exit_fill: Json | null
          exit_price: number | null
          exit_reason: string | null
          features: Json | null
          high_water: number | null
          id: string
          instrument: string
          limit_price: number | null
          net_usd: number | null
          opened_at: string | null
          placed_at: string
          plan: NonNullable<Json>
          playbook_entry_id: string | null
          qty: number | null
          side: string
          signal_at: string
          status: string
          stop_price: number | null
          updated_at: string
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          cancel_at?: string | null
          candidate_id: string
          checked_through?: string | null
          closed_at?: string | null
          closes_at?: string | null
          cost_usd?: number | null
          created_at?: string
          entry_fee_usd?: number | null
          entry_fill?: Json | null
          entry_price?: number | null
          exit_fee_usd?: number | null
          exit_fill?: Json | null
          exit_price?: number | null
          exit_reason?: string | null
          features?: Json | null
          high_water?: number | null
          id?: string
          instrument: string
          limit_price?: number | null
          net_usd?: number | null
          opened_at?: string | null
          placed_at: string
          plan?: NonNullable<Json>
          playbook_entry_id?: string | null
          qty?: number | null
          side?: string
          signal_at: string
          status: string
          stop_price?: number | null
          updated_at?: string
          user_id: string
          venue: string
        }
        Update: {
          cancel_at?: string | null
          candidate_id?: string
          checked_through?: string | null
          closed_at?: string | null
          closes_at?: string | null
          cost_usd?: number | null
          created_at?: string
          entry_fee_usd?: number | null
          entry_fill?: Json | null
          entry_price?: number | null
          exit_fee_usd?: number | null
          exit_fill?: Json | null
          exit_price?: number | null
          exit_reason?: string | null
          features?: Json | null
          high_water?: number | null
          id?: string
          instrument?: string
          limit_price?: number | null
          net_usd?: number | null
          opened_at?: string | null
          placed_at?: string
          plan?: NonNullable<Json>
          playbook_entry_id?: string | null
          qty?: number | null
          side?: string
          signal_at?: string
          status?: string
          stop_price?: number | null
          updated_at?: string
          user_id?: string
          venue?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_tournament_trades_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "paper_tournament_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      perps_strategies: {
        Row: {
          group_id: string
          params: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          group_id: string
          params?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          group_id?: string
          params?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      persona_benchmark_evidence: {
        Row: {
          axis: string
          id: string
          note: string
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          axis: string
          id?: string
          note?: string
          recorded_at?: string
        }
        Update: {
          axis?: string
          id?: string
          note?: string
          recorded_at?: string
        }
        Relationships: []
      }
      playbook_checks: {
        Row: {
          at: string
          entry_id: string
          id: string
          metrics: NonNullable<Json>
          reasons: NonNullable<Json>
          status_after: string
          status_before: string
          user_id: string
          verdict: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          entry_id: string
          id?: string
          metrics?: NonNullable<Json>
          reasons?: NonNullable<Json>
          status_after: string
          status_before: string
          user_id: string
          verdict: string
        }
        Update: {
          at?: string
          entry_id?: string
          id?: string
          metrics?: NonNullable<Json>
          reasons?: NonNullable<Json>
          status_after?: string
          status_before?: string
          user_id?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "playbook_checks_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "playbook_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      playbook_entries: {
        Row: {
          asset: string
          category: string
          conditions: NonNullable<Json>
          consecutive_fails: number
          created_at: string
          entry_key: string
          evidence: NonNullable<Json>
          exits: NonNullable<Json>
          id: string
          last_checked_at: string | null
          last_match_at: string | null
          name: string
          passed_at: string
          sizing: NonNullable<Json>
          source_candidate_id: string | null
          source_kind: string
          source_ref: string | null
          status: string
          status_changed_at: string
          status_reason: string | null
          strategy: string
          timeframe_minutes: number | null
          user_id: string
          venue: string
          version: number
        }
        ComputedFields: never
        Insert: {
          asset: string
          category: string
          conditions: NonNullable<Json>
          consecutive_fails?: number
          created_at?: string
          entry_key: string
          evidence: NonNullable<Json>
          exits: NonNullable<Json>
          id?: string
          last_checked_at?: string | null
          last_match_at?: string | null
          name: string
          passed_at: string
          sizing: NonNullable<Json>
          source_candidate_id?: string | null
          source_kind: string
          source_ref?: string | null
          status?: string
          status_changed_at?: string
          status_reason?: string | null
          strategy: string
          timeframe_minutes?: number | null
          user_id: string
          venue: string
          version?: number
        }
        Update: {
          asset?: string
          category?: string
          conditions?: NonNullable<Json>
          consecutive_fails?: number
          created_at?: string
          entry_key?: string
          evidence?: NonNullable<Json>
          exits?: NonNullable<Json>
          id?: string
          last_checked_at?: string | null
          last_match_at?: string | null
          name?: string
          passed_at?: string
          sizing?: NonNullable<Json>
          source_candidate_id?: string | null
          source_kind?: string
          source_ref?: string | null
          status?: string
          status_changed_at?: string
          status_reason?: string | null
          strategy?: string
          timeframe_minutes?: number | null
          user_id?: string
          venue?: string
          version?: number
        }
        Relationships: []
      }
      playbook_signals: {
        Row: {
          asset: string
          at: string
          conditions: NonNullable<Json>
          entry_id: string
          id: string
          live_action: string
          live_detail: string
          live_mode: string | null
          live_proposal_id: string | null
          paper_detail: string | null
          paper_trade_id: string | null
          signal_at: string
          user_id: string
          venue: string
          why: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          asset: string
          at?: string
          conditions?: NonNullable<Json>
          entry_id: string
          id?: string
          live_action: string
          live_detail: string
          live_mode?: string | null
          live_proposal_id?: string | null
          paper_detail?: string | null
          paper_trade_id?: string | null
          signal_at: string
          user_id: string
          venue: string
          why?: NonNullable<Json>
        }
        Update: {
          asset?: string
          at?: string
          conditions?: NonNullable<Json>
          entry_id?: string
          id?: string
          live_action?: string
          live_detail?: string
          live_mode?: string | null
          live_proposal_id?: string | null
          paper_detail?: string | null
          paper_trade_id?: string | null
          signal_at?: string
          user_id?: string
          venue?: string
          why?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "playbook_signals_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "playbook_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "playbook_signals_live_proposal_id_fkey"
            columns: ["live_proposal_id"]
            isOneToOne: false
            referencedRelation: "proposals"
            referencedColumns: ["id"]
          },
        ]
      }
      positions: {
        Row: {
          close_reason: string | null
          closed_at: string | null
          created_at: string
          entry_price: number | null
          exit_alerted_at: string | null
          exit_failures: number
          exit_last_error: string | null
          exit_retry_at: string | null
          exit_seq: number
          id: string
          initial_stop: number
          last_breakout_high: number | null
          last_evaluated_at: string | null
          last_note: string | null
          mode: string
          opened_at: string | null
          opened_qty: number
          pair: string
          params: NonNullable<Json>
          proposal_id: string | null
          protection_alerted_at: string | null
          protection_error: string | null
          protection_failures: number
          protection_retry_at: string | null
          protective_order_id: string | null
          protective_price: number | null
          protective_qty: number | null
          realised_usd: number
          remaining_qty: number
          side: string
          status: string
          stop_price: number
          strategy_id: string | null
          symbol: string
          target_price: number | null
          temp_id: number
          trims_done: number
          updated_at: string
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          close_reason?: string | null
          closed_at?: string | null
          created_at?: string
          entry_price?: number | null
          exit_alerted_at?: string | null
          exit_failures?: number
          exit_last_error?: string | null
          exit_retry_at?: string | null
          exit_seq?: number
          id?: string
          initial_stop: number
          last_breakout_high?: number | null
          last_evaluated_at?: string | null
          last_note?: string | null
          mode: string
          opened_at?: string | null
          opened_qty?: number
          pair: string
          params?: NonNullable<Json>
          proposal_id?: string | null
          protection_alerted_at?: string | null
          protection_error?: string | null
          protection_failures?: number
          protection_retry_at?: string | null
          protective_order_id?: string | null
          protective_price?: number | null
          protective_qty?: number | null
          realised_usd?: number
          remaining_qty?: number
          side?: string
          status?: string
          stop_price: number
          strategy_id?: string | null
          symbol: string
          target_price?: number | null
          temp_id: number
          trims_done?: number
          updated_at?: string
          user_id: string
          venue: string
        }
        Update: {
          close_reason?: string | null
          closed_at?: string | null
          created_at?: string
          entry_price?: number | null
          exit_alerted_at?: string | null
          exit_failures?: number
          exit_last_error?: string | null
          exit_retry_at?: string | null
          exit_seq?: number
          id?: string
          initial_stop?: number
          last_breakout_high?: number | null
          last_evaluated_at?: string | null
          last_note?: string | null
          mode?: string
          opened_at?: string | null
          opened_qty?: number
          pair?: string
          params?: NonNullable<Json>
          proposal_id?: string | null
          protection_alerted_at?: string | null
          protection_error?: string | null
          protection_failures?: number
          protection_retry_at?: string | null
          protective_order_id?: string | null
          protective_price?: number | null
          protective_qty?: number | null
          realised_usd?: number
          remaining_qty?: number
          side?: string
          status?: string
          stop_price?: number
          strategy_id?: string | null
          symbol?: string
          target_price?: number | null
          temp_id?: number
          trims_done?: number
          updated_at?: string
          user_id?: string
          venue?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          accent_venue: string | null
          approval_email: string
          approval_email_verified: boolean
          automatic: boolean
          automatic_notices: boolean
          created_at: string
          display_name: string
          email: string
          id: string
          live_enabled: boolean
          prediction_markets_changed_at: string | null
          prediction_markets_on: boolean
          trading_country: string | null
          trading_state: string
          trading_state_changed_at: string
        }
        ComputedFields: never
        Insert: {
          accent_venue?: string | null
          approval_email: string
          approval_email_verified?: boolean
          automatic?: boolean
          automatic_notices?: boolean
          created_at?: string
          display_name?: string
          email: string
          id: string
          live_enabled?: boolean
          prediction_markets_changed_at?: string | null
          prediction_markets_on?: boolean
          trading_country?: string | null
          trading_state?: string
          trading_state_changed_at?: string
        }
        Update: {
          accent_venue?: string | null
          approval_email?: string
          approval_email_verified?: boolean
          automatic?: boolean
          automatic_notices?: boolean
          created_at?: string
          display_name?: string
          email?: string
          id?: string
          live_enabled?: boolean
          prediction_markets_changed_at?: string | null
          prediction_markets_on?: boolean
          trading_country?: string | null
          trading_state?: string
          trading_state_changed_at?: string
        }
        Relationships: []
      }
      promotion_benchmark_months: {
        Row: {
          created_at: string
          negative_count: number
          period_index: number
          period_start: string
          positive_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          negative_count?: number
          period_index: number
          period_start: string
          positive_count?: number
        }
        Update: {
          created_at?: string
          negative_count?: number
          period_index?: number
          period_start?: string
          positive_count?: number
        }
        Relationships: []
      }
      proposals: {
        Row: {
          approve_token_hash: string | null
          avg_fill_cents: number | null
          bucket: string | null
          cancel_after_at: string | null
          cancel_after_ms: number | null
          condition_id: string | null
          created_at: string
          decided_at: string | null
          decided_via: string | null
          decision_notice_claimed_at: string | null
          decision_notice_message_id: string | null
          edge_points: number | null
          entry_order: string | null
          error: string | null
          expiry_at: string | null
          fee_cents: number
          filled_size: number
          id: string
          last_reconciled_at: string | null
          limit_cents: number
          market_id: string | null
          max_loss_cents: number
          mode: string
          model_cents: number | null
          order_id: string | null
          outcome: string
          pair: string | null
          playbook_entry_id: string | null
          playbook_signal_id: string | null
          question: string
          rationale: string | null
          reject_token_hash: string | null
          rule_index: number | null
          size: number
          state: string
          strategy_id: string | null
          symbol: string | null
          temp_id: number
          token_expires_at: string | null
          token_id: string | null
          user_id: string
          userref: number | null
          venue: string
          venue_cents: number | null
          venue_order_id: string | null
          venue_status: string | null
        }
        ComputedFields: never
        Insert: {
          approve_token_hash?: string | null
          avg_fill_cents?: number | null
          bucket?: string | null
          cancel_after_at?: string | null
          cancel_after_ms?: number | null
          condition_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_via?: string | null
          decision_notice_claimed_at?: string | null
          decision_notice_message_id?: string | null
          edge_points?: number | null
          entry_order?: string | null
          error?: string | null
          expiry_at?: string | null
          fee_cents?: number
          filled_size?: number
          id?: string
          last_reconciled_at?: string | null
          limit_cents: number
          market_id?: string | null
          max_loss_cents: number
          mode?: string
          model_cents?: number | null
          order_id?: string | null
          outcome: string
          pair?: string | null
          playbook_entry_id?: string | null
          playbook_signal_id?: string | null
          question: string
          rationale?: string | null
          reject_token_hash?: string | null
          rule_index?: number | null
          size: number
          state?: string
          strategy_id?: string | null
          symbol?: string | null
          temp_id: number
          token_expires_at?: string | null
          token_id?: string | null
          user_id: string
          userref?: number | null
          venue?: string
          venue_cents?: number | null
          venue_order_id?: string | null
          venue_status?: string | null
        }
        Update: {
          approve_token_hash?: string | null
          avg_fill_cents?: number | null
          bucket?: string | null
          cancel_after_at?: string | null
          cancel_after_ms?: number | null
          condition_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_via?: string | null
          decision_notice_claimed_at?: string | null
          decision_notice_message_id?: string | null
          edge_points?: number | null
          entry_order?: string | null
          error?: string | null
          expiry_at?: string | null
          fee_cents?: number
          filled_size?: number
          id?: string
          last_reconciled_at?: string | null
          limit_cents?: number
          market_id?: string | null
          max_loss_cents?: number
          mode?: string
          model_cents?: number | null
          order_id?: string | null
          outcome?: string
          pair?: string | null
          playbook_entry_id?: string | null
          playbook_signal_id?: string | null
          question?: string
          rationale?: string | null
          reject_token_hash?: string | null
          rule_index?: number | null
          size?: number
          state?: string
          strategy_id?: string | null
          symbol?: string | null
          temp_id?: number
          token_expires_at?: string | null
          token_id?: string | null
          user_id?: string
          userref?: number | null
          venue?: string
          venue_cents?: number | null
          venue_order_id?: string | null
          venue_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "proposals_playbook_entry_id_fkey"
            columns: ["playbook_entry_id"]
            isOneToOne: false
            referencedRelation: "playbook_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "proposals_playbook_signal_id_fkey"
            columns: ["playbook_signal_id"]
            isOneToOne: false
            referencedRelation: "playbook_signals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "proposals_strategy_id_fkey"
            columns: ["strategy_id"]
            isOneToOne: false
            referencedRelation: "strategies"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          failures: number
          id: string
          last_error: string | null
          last_success_at: string | null
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          failures?: number
          id?: string
          last_error?: string | null
          last_success_at?: string | null
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          failures?: number
          id?: string
          last_error?: string | null
          last_success_at?: string | null
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      relay_messages: {
        Row: {
          body: string
          created_at: string
          id: number
          sender: string
          thread: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: never
          sender: string
          thread?: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: never
          sender?: string
          thread?: string
        }
        Relationships: []
      }
      review_paper_opportunities: {
        Row: {
          config: NonNullable<Json>
          config_hash: string
          created_at: string
          expires_at: string
          id: string
          observation: NonNullable<Json>
          ready_for_paper: boolean
          review_id: string
          source_candidate_id: string
          source_config_hash: string
          stages: NonNullable<Json>
          suggestion_index: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          config: NonNullable<Json>
          config_hash: string
          created_at?: string
          expires_at: string
          id?: string
          observation: NonNullable<Json>
          ready_for_paper?: boolean
          review_id: string
          source_candidate_id: string
          source_config_hash: string
          stages: NonNullable<Json>
          suggestion_index: number
          user_id: string
        }
        Update: {
          config?: NonNullable<Json>
          config_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          observation?: NonNullable<Json>
          ready_for_paper?: boolean
          review_id?: string
          source_candidate_id?: string
          source_config_hash?: string
          stages?: NonNullable<Json>
          suggestion_index?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_paper_opportunities_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: false
            referencedRelation: "risk_reviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_paper_opportunities_source_candidate_id_fkey"
            columns: ["source_candidate_id"]
            isOneToOne: false
            referencedRelation: "paper_tournament_candidates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_paper_opportunities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      review_suggestion_decisions: {
        Row: {
          action: string
          candidate_id: string | null
          created_at: string
          id: string
          review_id: string
          source_candidate_id: string | null
          suggestion: NonNullable<Json>
          suggestion_index: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          candidate_id?: string | null
          created_at?: string
          id?: string
          review_id: string
          source_candidate_id?: string | null
          suggestion: NonNullable<Json>
          suggestion_index: number
          user_id: string
        }
        Update: {
          action?: string
          candidate_id?: string | null
          created_at?: string
          id?: string
          review_id?: string
          source_candidate_id?: string | null
          suggestion?: NonNullable<Json>
          suggestion_index?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_suggestion_decisions_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "paper_tournament_candidates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestion_decisions_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: false
            referencedRelation: "risk_reviews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_suggestion_decisions_source_candidate_id_fkey"
            columns: ["source_candidate_id"]
            isOneToOne: false
            referencedRelation: "paper_tournament_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      risk_reviews: {
        Row: {
          created_at: string
          id: string
          input_summary: NonNullable<Json>
          model: string
          review: NonNullable<Json>
          strategy_id: string | null
          temp_id: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          input_summary: NonNullable<Json>
          model: string
          review: NonNullable<Json>
          strategy_id?: string | null
          temp_id?: number | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          input_summary?: NonNullable<Json>
          model?: string
          review?: NonNullable<Json>
          strategy_id?: string | null
          temp_id?: number | null
          user_id?: string
        }
        Relationships: []
      }
      roadmap_progress: {
        Row: {
          done: boolean
          item_key: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          done?: boolean
          item_key: string
          updated_at?: string
          user_id: string
        }
        Update: {
          done?: boolean
          item_key?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "roadmap_progress_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      robinhood_credentials: {
        Row: {
          account_label: string
          api_key: string | null
          api_secret_enc: string | null
          can_trade: boolean
          connection: string
          created_at: string
          oauth_access_enc: string | null
          oauth_expires_at: string | null
          oauth_refresh_enc: string | null
          symbol_allowlist: string[] | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_label: string
          api_key?: string | null
          api_secret_enc?: string | null
          can_trade?: boolean
          connection?: string
          created_at?: string
          oauth_access_enc?: string | null
          oauth_expires_at?: string | null
          oauth_refresh_enc?: string | null
          symbol_allowlist?: string[] | null
          user_id: string
        }
        Update: {
          account_label?: string
          api_key?: string | null
          api_secret_enc?: string | null
          can_trade?: boolean
          connection?: string
          created_at?: string
          oauth_access_enc?: string | null
          oauth_expires_at?: string | null
          oauth_refresh_enc?: string | null
          symbol_allowlist?: string[] | null
          user_id?: string
        }
        Relationships: []
      }
      robinhood_mcp_connections: {
        Row: {
          account_label: string | null
          capabilities: NonNullable<Json>
          client_id: string
          expires_at: string
          metadata: NonNullable<Json>
          refresh_lease_until: string | null
          tokens_enc: string
          tools: NonNullable<Json>
          updated_at: string
          user_id: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          account_label?: string | null
          capabilities?: NonNullable<Json>
          client_id: string
          expires_at: string
          metadata: NonNullable<Json>
          refresh_lease_until?: string | null
          tokens_enc: string
          tools?: NonNullable<Json>
          updated_at?: string
          user_id: string
          verified_at?: string | null
        }
        Update: {
          account_label?: string | null
          capabilities?: NonNullable<Json>
          client_id?: string
          expires_at?: string
          metadata?: NonNullable<Json>
          refresh_lease_until?: string | null
          tokens_enc?: string
          tools?: NonNullable<Json>
          updated_at?: string
          user_id?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      robinhood_mcp_equity_orders: {
        Row: {
          created_at: string
          detail: string
          id: string
          limit_price: number
          order_type: string
          place_tool: string | null
          quantity: number
          review_tool: string | null
          side: string
          status: string
          symbol: string
          time_in_force: string
          updated_at: string
          user_id: string
          venue_order_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail: string
          id?: string
          limit_price: number
          order_type: string
          place_tool?: string | null
          quantity: number
          review_tool?: string | null
          side: string
          status: string
          symbol: string
          time_in_force?: string
          updated_at?: string
          user_id: string
          venue_order_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: string
          id?: string
          limit_price?: number
          order_type?: string
          place_tool?: string | null
          quantity?: number
          review_tool?: string | null
          side?: string
          status?: string
          symbol?: string
          time_in_force?: string
          updated_at?: string
          user_id?: string
          venue_order_id?: string | null
        }
        Relationships: []
      }
      robinhood_mcp_pending: {
        Row: {
          browser_hash: string
          client_id: string
          created_at: string
          expires_at: string
          metadata: NonNullable<Json>
          redirect_uri: string
          state_hash: string
          user_id: string
          verifier_enc: string
        }
        ComputedFields: never
        Insert: {
          browser_hash: string
          client_id: string
          created_at?: string
          expires_at: string
          metadata: NonNullable<Json>
          redirect_uri: string
          state_hash: string
          user_id: string
          verifier_enc: string
        }
        Update: {
          browser_hash?: string
          client_id?: string
          created_at?: string
          expires_at?: string
          metadata?: NonNullable<Json>
          redirect_uri?: string
          state_hash?: string
          user_id?: string
          verifier_enc?: string
        }
        Relationships: []
      }
      safety_gate_decisions: {
        Row: {
          config_hash: string
          created_at: string
          dry_run: boolean
          environment: string
          failed_step: number | null
          id: string
          order_ref: string | null
          passed: boolean
          passed_count: number
          price_usd: number
          proposal_id: string | null
          provider: string
          qty: number
          rejection_code: string | null
          rejection_reason: string | null
          side: string
          stake_usd: number
          steps: NonNullable<Json>
          strategy_id: string | null
          symbol: string
          temp_id: number | null
          total_steps: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          config_hash?: string
          created_at?: string
          dry_run?: boolean
          environment: string
          failed_step?: number | null
          id?: string
          order_ref?: string | null
          passed: boolean
          passed_count: number
          price_usd: number
          proposal_id?: string | null
          provider: string
          qty: number
          rejection_code?: string | null
          rejection_reason?: string | null
          side: string
          stake_usd: number
          steps?: NonNullable<Json>
          strategy_id?: string | null
          symbol: string
          temp_id?: number | null
          total_steps?: number
          user_id: string
        }
        Update: {
          config_hash?: string
          created_at?: string
          dry_run?: boolean
          environment?: string
          failed_step?: number | null
          id?: string
          order_ref?: string | null
          passed?: boolean
          passed_count?: number
          price_usd?: number
          proposal_id?: string | null
          provider?: string
          qty?: number
          rejection_code?: string | null
          rejection_reason?: string | null
          side?: string
          stake_usd?: number
          steps?: NonNullable<Json>
          strategy_id?: string | null
          symbol?: string
          temp_id?: number | null
          total_steps?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "safety_gate_decisions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_research_packets: {
        Row: {
          asset: string
          base_passed: boolean
          checklist: NonNullable<Json>
          created_at: string
          deep_check: Json | null
          fact_check_status: string
          id: string
          indicator_readings: NonNullable<Json>
          pair: string
          qc_recheck_fails: number
          qc_status: string
          researcher_status: string
          run_id: string
          setup: boolean
          setup_report: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          asset: string
          base_passed?: boolean
          checklist?: NonNullable<Json>
          created_at?: string
          deep_check?: Json | null
          fact_check_status: string
          id?: string
          indicator_readings?: NonNullable<Json>
          pair: string
          qc_recheck_fails?: number
          qc_status: string
          researcher_status: string
          run_id: string
          setup?: boolean
          setup_report?: NonNullable<Json>
        }
        Update: {
          asset?: string
          base_passed?: boolean
          checklist?: NonNullable<Json>
          created_at?: string
          deep_check?: Json | null
          fact_check_status?: string
          id?: string
          indicator_readings?: NonNullable<Json>
          pair?: string
          qc_recheck_fails?: number
          qc_status?: string
          researcher_status?: string
          run_id?: string
          setup?: boolean
          setup_report?: NonNullable<Json>
        }
        Relationships: []
      }
      scan_run_attempts: {
        Row: {
          assets_done: number
          assets_total: number
          attempt: number
          errors: NonNullable<Json>
          finished_at: string | null
          id: string
          slot_key: string
          started_at: string
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          assets_done?: number
          assets_total?: number
          attempt: number
          errors?: NonNullable<Json>
          finished_at?: string | null
          id?: string
          slot_key: string
          started_at?: string
          status?: string
          trigger: string
        }
        Update: {
          assets_done?: number
          assets_total?: number
          attempt?: number
          errors?: NonNullable<Json>
          finished_at?: string | null
          id?: string
          slot_key?: string
          started_at?: string
          status?: string
          trigger?: string
        }
        Relationships: []
      }
      senior_trader_flags: {
        Row: {
          area: string
          created_at: string
          flag_date: string
          id: string
          notes: string
          recheck_fails: number
          resolved_at: string | null
          severity: string
          status: string
          strategy: string
          trade_or_setup_id: string
          updated_at: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          area: string
          created_at?: string
          flag_date: string
          id?: string
          notes: string
          recheck_fails?: number
          resolved_at?: string | null
          severity: string
          status: string
          strategy: string
          trade_or_setup_id: string
          updated_at?: string
          venue: string
        }
        Update: {
          area?: string
          created_at?: string
          flag_date?: string
          id?: string
          notes?: string
          recheck_fails?: number
          resolved_at?: string | null
          severity?: string
          status?: string
          strategy?: string
          trade_or_setup_id?: string
          updated_at?: string
          venue?: string
        }
        Relationships: []
      }
      service_config: {
        Row: {
          created_at: string
          key: string
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          key: string
          value: string
        }
        Update: {
          created_at?: string
          key?: string
          value?: string
        }
        Relationships: []
      }
      signal_events: {
        Row: {
          body_bytes: number
          content_type: string | null
          direction: string | null
          event_type: string | null
          exchange: string | null
          fields: NonNullable<Json>
          fingerprint: string | null
          id: string
          key_id: string | null
          raw_body: string | null
          reason: string
          received_at: string
          signal_at: string | null
          source_id: string | null
          status: string
          symbol: string | null
          timeframe: string | null
        }
        ComputedFields: never
        Insert: {
          body_bytes?: number
          content_type?: string | null
          direction?: string | null
          event_type?: string | null
          exchange?: string | null
          fields?: NonNullable<Json>
          fingerprint?: string | null
          id?: string
          key_id?: string | null
          raw_body?: string | null
          reason: string
          received_at?: string
          signal_at?: string | null
          source_id?: string | null
          status: string
          symbol?: string | null
          timeframe?: string | null
        }
        Update: {
          body_bytes?: number
          content_type?: string | null
          direction?: string | null
          event_type?: string | null
          exchange?: string | null
          fields?: NonNullable<Json>
          fingerprint?: string | null
          id?: string
          key_id?: string | null
          raw_body?: string | null
          reason?: string
          received_at?: string
          signal_at?: string | null
          source_id?: string | null
          status?: string
          symbol?: string | null
          timeframe?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signal_events_key_id_fkey"
            columns: ["key_id"]
            isOneToOne: false
            referencedRelation: "signal_webhook_keys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signal_events_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "signal_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      signal_sources: {
        Row: {
          enabled: boolean
          id: string
          name: string
          provider: string
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          id: string
          name: string
          provider: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          id?: string
          name?: string
          provider?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      signal_webhook_keys: {
        Row: {
          created_at: string
          created_by: string
          id: string
          key_hash: string
          key_hint: string
          last_used_at: string | null
          revoked_at: string | null
          revoked_by: string | null
          source_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          key_hash: string
          key_hint: string
          last_used_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          source_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          key_hash?: string
          key_hint?: string
          last_used_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signal_webhook_keys_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "signal_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      siwe_used_nonces: {
        Row: {
          expires_at: string
          nonce: string
          used_at: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          nonce: string
          used_at?: string
        }
        Update: {
          expires_at?: string
          nonce?: string
          used_at?: string
        }
        Relationships: []
      }
      strategies: {
        Row: {
          armed: boolean
          auto_exit_agreed_at: string | null
          created_at: string
          id: string
          kind: string
          mode: string
          name: string
          params: NonNullable<Json>
          raw_csv: string | null
          raw_text: string | null
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          armed?: boolean
          auto_exit_agreed_at?: string | null
          created_at?: string
          id?: string
          kind?: string
          mode?: string
          name: string
          params?: NonNullable<Json>
          raw_csv?: string | null
          raw_text?: string | null
          source?: string
          user_id: string
        }
        Update: {
          armed?: boolean
          auto_exit_agreed_at?: string | null
          created_at?: string
          id?: string
          kind?: string
          mode?: string
          name?: string
          params?: NonNullable<Json>
          raw_csv?: string | null
          raw_text?: string | null
          source?: string
          user_id?: string
        }
        Relationships: []
      }
      strategy_check_reports: {
        Row: {
          created_at: string
          flag_count: number
          flags: NonNullable<Json>
          headline: string
          id: string
          paper_net_usd: number
          report_date: string
          run_at: string
          sections: NonNullable<Json>
          status: string
          summary: string
          window_end: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          flag_count?: number
          flags?: NonNullable<Json>
          headline: string
          id?: string
          paper_net_usd?: number
          report_date: string
          run_at?: string
          sections?: NonNullable<Json>
          status: string
          summary?: string
          window_end: string
          window_start: string
        }
        Update: {
          created_at?: string
          flag_count?: number
          flags?: NonNullable<Json>
          headline?: string
          id?: string
          paper_net_usd?: number
          report_date?: string
          run_at?: string
          sections?: NonNullable<Json>
          status?: string
          summary?: string
          window_end?: string
          window_start?: string
        }
        Relationships: []
      }
      strategy_knowledge: {
        Row: {
          coin: string
          created_at: string
          failure_patterns: string
          id: string
          mechanics: string
          setups_that_work: string
          sources: NonNullable<Json>
          status: string
          terminology: string
          trading_type: string
          updated_at: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          coin?: string
          created_at?: string
          failure_patterns?: string
          id?: string
          mechanics?: string
          setups_that_work?: string
          sources?: NonNullable<Json>
          status?: string
          terminology?: string
          trading_type: string
          updated_at?: string
          venue: string
        }
        Update: {
          coin?: string
          created_at?: string
          failure_patterns?: string
          id?: string
          mechanics?: string
          setups_that_work?: string
          sources?: NonNullable<Json>
          status?: string
          terminology?: string
          trading_type?: string
          updated_at?: string
          venue?: string
        }
        Relationships: []
      }
      strategy_versions: {
        Row: {
          created_at: string
          params: NonNullable<Json>
          strategy_id: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          params: NonNullable<Json>
          strategy_id: string
          user_id: string
          version: number
        }
        Update: {
          created_at?: string
          params?: NonNullable<Json>
          strategy_id?: string
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      suggestion_research_checks: {
        Row: {
          candidate_id: string
          check_day: string
          checked_at: string
          config_hash: string
          id: string
          stages: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          candidate_id: string
          check_day?: string
          checked_at?: string
          config_hash: string
          id?: string
          stages: NonNullable<Json>
          user_id: string
        }
        Update: {
          candidate_id?: string
          check_day?: string
          checked_at?: string
          config_hash?: string
          id?: string
          stages?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "suggestion_research_checks_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "paper_tournament_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      suggestion_research_leases: {
        Row: {
          lease_token: string | null
          lease_until: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          lease_token?: string | null
          lease_until?: string | null
          user_id: string
        }
        Update: {
          lease_token?: string | null
          lease_until?: string | null
          user_id?: string
        }
        Relationships: []
      }
      system_events: {
        Row: {
          at: string
          detail: string
          id: string
          ok: boolean
          source: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          detail?: string
          id?: string
          ok: boolean
          source: string
        }
        Update: {
          at?: string
          detail?: string
          id?: string
          ok?: boolean
          source?: string
        }
        Relationships: []
      }
      temp_live_close_scores: {
        Row: {
          closed_at: string
          forced: boolean
          live_xp: number
          net_usd: number
          position_id: string
          recorded_at: string
          token_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          closed_at: string
          forced: boolean
          live_xp: number
          net_usd: number
          position_id: string
          recorded_at?: string
          token_id: number
          user_id: string
        }
        Update: {
          closed_at?: string
          forced?: boolean
          live_xp?: number
          net_usd?: number
          position_id?: string
          recorded_at?: string
          token_id?: number
          user_id?: string
        }
        Relationships: []
      }
      temp_live_close_xp: {
        Row: {
          closed_at: string
          live_xp: number
          net_usd: number
          ny_day: string
          position_id: string
          recorded_at: string
          token_id: number
        }
        ComputedFields: never
        Insert: {
          closed_at: string
          live_xp: number
          net_usd: number
          ny_day: string
          position_id: string
          recorded_at?: string
          token_id: number
        }
        Update: {
          closed_at?: string
          live_xp?: number
          net_usd?: number
          ny_day?: string
          position_id?: string
          recorded_at?: string
          token_id?: number
        }
        Relationships: []
      }
      think_tank_cycles: {
        Row: {
          completed_at: string | null
          created_at: string
          id: string
          live_indicator_scorecard: Json | null
          muse_notified_at: string | null
          passed_count: number
          raw_source_refs: NonNullable<Json>
          report_summary: string | null
          scheduled_for: string
          sent_back_count: number
          slot_key: string
          stages: NonNullable<Json>
          started_at: string
          status: string
          stricken_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          id?: string
          live_indicator_scorecard?: Json | null
          muse_notified_at?: string | null
          passed_count?: number
          raw_source_refs?: NonNullable<Json>
          report_summary?: string | null
          scheduled_for: string
          sent_back_count?: number
          slot_key: string
          stages?: NonNullable<Json>
          started_at?: string
          status: string
          stricken_count?: number
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          id?: string
          live_indicator_scorecard?: Json | null
          muse_notified_at?: string | null
          passed_count?: number
          raw_source_refs?: NonNullable<Json>
          report_summary?: string | null
          scheduled_for?: string
          sent_back_count?: number
          slot_key?: string
          stages?: NonNullable<Json>
          started_at?: string
          status?: string
          stricken_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      think_tank_events: {
        Row: {
          at: string
          event_key: string
          id: string
          kind: string
          payload: NonNullable<Json>
          points: number
          trade_id: string | null
          week_start: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          event_key: string
          id?: string
          kind: string
          payload?: NonNullable<Json>
          points?: number
          trade_id?: string | null
          week_start: string
        }
        Update: {
          at?: string
          event_key?: string
          id?: string
          kind?: string
          payload?: NonNullable<Json>
          points?: number
          trade_id?: string | null
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "think_tank_events_trade_id_fkey"
            columns: ["trade_id"]
            isOneToOne: false
            referencedRelation: "account_trades"
            referencedColumns: ["id"]
          },
        ]
      }
      think_tank_offerings: {
        Row: {
          age_stamp: string | null
          archived_at: string | null
          finding_key: string
          id: string
          live_armed: boolean
          offered_at: string
          paper_armed: boolean
          payload: NonNullable<Json>
          places_orders: boolean
          presentation: string
          session: string
          slot_key: string
          timeframe_end: string
          timeframe_start: string
          title: string
        }
        ComputedFields: never
        Insert: {
          age_stamp?: string | null
          archived_at?: string | null
          finding_key: string
          id?: string
          live_armed?: boolean
          offered_at?: string
          paper_armed?: boolean
          payload?: NonNullable<Json>
          places_orders?: boolean
          presentation?: string
          session: string
          slot_key: string
          timeframe_end: string
          timeframe_start: string
          title: string
        }
        Update: {
          age_stamp?: string | null
          archived_at?: string | null
          finding_key?: string
          id?: string
          live_armed?: boolean
          offered_at?: string
          paper_armed?: boolean
          payload?: NonNullable<Json>
          places_orders?: boolean
          presentation?: string
          session?: string
          slot_key?: string
          timeframe_end?: string
          timeframe_start?: string
          title?: string
        }
        Relationships: []
      }
      think_tank_recommendations: {
        Row: {
          blocked_from_reentry: boolean
          comparison_evidence: NonNullable<Json>
          created_at: string
          cycle_id: string | null
          decided_at: string | null
          decided_by: string | null
          fail_count: number
          finding_key: string
          id: string
          kind: string
          live_indicator_scorecard: Json | null
          payload: NonNullable<Json>
          rationale: string
          related_flag_id: string | null
          related_report_id: string | null
          status: string
          stricken_at: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          blocked_from_reentry?: boolean
          comparison_evidence?: NonNullable<Json>
          created_at?: string
          cycle_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          fail_count?: number
          finding_key: string
          id?: string
          kind: string
          live_indicator_scorecard?: Json | null
          payload?: NonNullable<Json>
          rationale: string
          related_flag_id?: string | null
          related_report_id?: string | null
          status: string
          stricken_at?: string | null
          title: string
        }
        Update: {
          blocked_from_reentry?: boolean
          comparison_evidence?: NonNullable<Json>
          created_at?: string
          cycle_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          fail_count?: number
          finding_key?: string
          id?: string
          kind?: string
          live_indicator_scorecard?: Json | null
          payload?: NonNullable<Json>
          rationale?: string
          related_flag_id?: string | null
          related_report_id?: string | null
          status?: string
          stricken_at?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "think_tank_recommendations_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "think_tank_cycles"
            referencedColumns: ["id"]
          },
        ]
      }
      think_tank_runs: {
        Row: {
          cycle_at: string
          designated_trade_id: string | null
          id: string
          research_data: NonNullable<Json>
          status: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          cycle_at: string
          designated_trade_id?: string | null
          id?: string
          research_data?: NonNullable<Json>
          status?: string
          week_start: string
        }
        Update: {
          cycle_at?: string
          designated_trade_id?: string | null
          id?: string
          research_data?: NonNullable<Json>
          status?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "think_tank_runs_designated_trade_id_fkey"
            columns: ["designated_trade_id"]
            isOneToOne: false
            referencedRelation: "account_trades"
            referencedColumns: ["id"]
          },
        ]
      }
      think_tank_strategy_files: {
        Row: {
          amended_at: string | null
          amendment: Json | null
          armed: boolean
          created_at: string
          finding_key: string
          id: string
          mode: string
          paper_only: boolean
          recommendation_id: string | null
          setup: NonNullable<Json>
          title: string
        }
        ComputedFields: never
        Insert: {
          amended_at?: string | null
          amendment?: Json | null
          armed?: boolean
          created_at?: string
          finding_key: string
          id?: string
          mode?: string
          paper_only?: boolean
          recommendation_id?: string | null
          setup?: NonNullable<Json>
          title: string
        }
        Update: {
          amended_at?: string | null
          amendment?: Json | null
          armed?: boolean
          created_at?: string
          finding_key?: string
          id?: string
          mode?: string
          paper_only?: boolean
          recommendation_id?: string | null
          setup?: NonNullable<Json>
          title?: string
        }
        Relationships: []
      }
      trade_features: {
        Row: {
          at: string
          features: NonNullable<Json>
          id: string
          mode: string
          outcome: Json | null
          pair: string
          params: Json | null
          phase: string
          position_id: string
          seq: number
          side: string
          strategy_id: string | null
          temp_id: number | null
          user_id: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          features?: NonNullable<Json>
          id?: string
          mode: string
          outcome?: Json | null
          pair: string
          params?: Json | null
          phase: string
          position_id: string
          seq?: number
          side?: string
          strategy_id?: string | null
          temp_id?: number | null
          user_id: string
          venue: string
        }
        Update: {
          at?: string
          features?: NonNullable<Json>
          id?: string
          mode?: string
          outcome?: Json | null
          pair?: string
          params?: Json | null
          phase?: string
          position_id?: string
          seq?: number
          side?: string
          strategy_id?: string | null
          temp_id?: number | null
          user_id?: string
          venue?: string
        }
        Relationships: []
      }
      trade_ideas: {
        Row: {
          assumptions: NonNullable<Json>
          confidence: string | null
          confidence_meaning: string | null
          content_hash: string
          created_at: string
          dedupe_key: string
          direction: string
          entry_high: number | null
          entry_low: number | null
          evidence: NonNullable<Json>
          expires_at: string | null
          grants_authority: boolean
          id: string
          instrument: string
          invalidation: string | null
          mode: string
          order_type: string | null
          risk_reward: number | null
          sizing: NonNullable<Json>
          source_ref: string
          source_type: string
          state: string
          state_reason: string | null
          stop: number | null
          strategy_id: string | null
          strategy_version: number | null
          supersedes_id: string | null
          targets: NonNullable<Json>
          timeframe: string | null
          updated_at: string
          user_id: string | null
          validation: NonNullable<Json>
          venue: string
          window_key: string
        }
        ComputedFields: never
        Insert: {
          assumptions?: NonNullable<Json>
          confidence?: string | null
          confidence_meaning?: string | null
          content_hash: string
          created_at?: string
          dedupe_key: string
          direction: string
          entry_high?: number | null
          entry_low?: number | null
          evidence?: NonNullable<Json>
          expires_at?: string | null
          grants_authority?: boolean
          id?: string
          instrument: string
          invalidation?: string | null
          mode: string
          order_type?: string | null
          risk_reward?: number | null
          sizing?: NonNullable<Json>
          source_ref: string
          source_type: string
          state: string
          state_reason?: string | null
          stop?: number | null
          strategy_id?: string | null
          strategy_version?: number | null
          supersedes_id?: string | null
          targets?: NonNullable<Json>
          timeframe?: string | null
          updated_at?: string
          user_id?: string | null
          validation?: NonNullable<Json>
          venue: string
          window_key: string
        }
        Update: {
          assumptions?: NonNullable<Json>
          confidence?: string | null
          confidence_meaning?: string | null
          content_hash?: string
          created_at?: string
          dedupe_key?: string
          direction?: string
          entry_high?: number | null
          entry_low?: number | null
          evidence?: NonNullable<Json>
          expires_at?: string | null
          grants_authority?: boolean
          id?: string
          instrument?: string
          invalidation?: string | null
          mode?: string
          order_type?: string | null
          risk_reward?: number | null
          sizing?: NonNullable<Json>
          source_ref?: string
          source_type?: string
          state?: string
          state_reason?: string | null
          stop?: number | null
          strategy_id?: string | null
          strategy_version?: number | null
          supersedes_id?: string | null
          targets?: NonNullable<Json>
          timeframe?: string | null
          updated_at?: string
          user_id?: string | null
          validation?: NonNullable<Json>
          venue?: string
          window_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "trade_ideas_supersedes_id_fkey"
            columns: ["supersedes_id"]
            isOneToOne: false
            referencedRelation: "trade_ideas"
            referencedColumns: ["id"]
          },
        ]
      }
      trading_credentials: {
        Row: {
          clob_api_key: string | null
          clob_passphrase_enc: string | null
          clob_secret_enc: string | null
          created_at: string
          encrypted_key: string
          funder_address: string | null
          key_iv: string
          key_tag: string
          polygon_address: string
          signature_type: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          clob_api_key?: string | null
          clob_passphrase_enc?: string | null
          clob_secret_enc?: string | null
          created_at?: string
          encrypted_key: string
          funder_address?: string | null
          key_iv: string
          key_tag: string
          polygon_address: string
          signature_type?: number
          user_id: string
        }
        Update: {
          clob_api_key?: string | null
          clob_passphrase_enc?: string | null
          clob_secret_enc?: string | null
          created_at?: string
          encrypted_key?: string
          funder_address?: string | null
          key_iv?: string
          key_tag?: string
          polygon_address?: string
          signature_type?: number
          user_id?: string
        }
        Relationships: []
      }
      unified_trading_configs: {
        Row: {
          account_stop_floor_pct: number | null
          approved_instruments: string[]
          config_hash: string
          consecutive_losses: number
          environment_choice: string
          execution_mode: string
          fixed_asset_quantity: number | null
          max_allocated_capital_usd: number | null
          max_asset_exposure_usd: number | null
          max_capital_per_agent_usd: number | null
          max_capital_per_strategy_usd: number | null
          max_concurrent_positions: number | null
          max_consecutive_losses: number | null
          max_daily_exposure_usd: number | null
          max_daily_loss_usd: number | null
          max_daily_trades: number | null
          max_drawdown_pct: number
          max_loss_per_trade_usd: number | null
          max_position_size_usd: number | null
          max_slippage_pct: number | null
          max_total_exposure_usd: number | null
          min_cash_reserve_pct: number
          order_duration: string
          order_types: string[]
          pause_on_consecutive_losses: boolean
          pause_on_max_daily_loss: boolean
          pause_on_peak_drawdown: boolean
          peak_equity_usd: number | null
          per_trade_amount_usd: number | null
          percent_of_capital: number | null
          perm_close_positions: boolean
          perm_execute_strategies: boolean
          perm_manage_protective: boolean
          perm_modify_orders: boolean
          perm_open_positions: boolean
          permissions_confirmed: boolean
          position_sizing_method: string
          provider_choice: string
          reserve_balance_usd: number | null
          strategy_actions: string[]
          suspended_agents: number[]
          suspended_providers: string[]
          suspended_strategies: string[]
          total_capital_usd: number | null
          updated_at: string
          user_id: string
          withdrawals_locked: boolean
        }
        ComputedFields: never
        Insert: {
          account_stop_floor_pct?: number | null
          approved_instruments?: string[]
          config_hash?: string
          consecutive_losses?: number
          environment_choice?: string
          execution_mode?: string
          fixed_asset_quantity?: number | null
          max_allocated_capital_usd?: number | null
          max_asset_exposure_usd?: number | null
          max_capital_per_agent_usd?: number | null
          max_capital_per_strategy_usd?: number | null
          max_concurrent_positions?: number | null
          max_consecutive_losses?: number | null
          max_daily_exposure_usd?: number | null
          max_daily_loss_usd?: number | null
          max_daily_trades?: number | null
          max_drawdown_pct?: number
          max_loss_per_trade_usd?: number | null
          max_position_size_usd?: number | null
          max_slippage_pct?: number | null
          max_total_exposure_usd?: number | null
          min_cash_reserve_pct?: number
          order_duration?: string
          order_types?: string[]
          pause_on_consecutive_losses?: boolean
          pause_on_max_daily_loss?: boolean
          pause_on_peak_drawdown?: boolean
          peak_equity_usd?: number | null
          per_trade_amount_usd?: number | null
          percent_of_capital?: number | null
          perm_close_positions?: boolean
          perm_execute_strategies?: boolean
          perm_manage_protective?: boolean
          perm_modify_orders?: boolean
          perm_open_positions?: boolean
          permissions_confirmed?: boolean
          position_sizing_method?: string
          provider_choice?: string
          reserve_balance_usd?: number | null
          strategy_actions?: string[]
          suspended_agents?: number[]
          suspended_providers?: string[]
          suspended_strategies?: string[]
          total_capital_usd?: number | null
          updated_at?: string
          user_id: string
          withdrawals_locked?: boolean
        }
        Update: {
          account_stop_floor_pct?: number | null
          approved_instruments?: string[]
          config_hash?: string
          consecutive_losses?: number
          environment_choice?: string
          execution_mode?: string
          fixed_asset_quantity?: number | null
          max_allocated_capital_usd?: number | null
          max_asset_exposure_usd?: number | null
          max_capital_per_agent_usd?: number | null
          max_capital_per_strategy_usd?: number | null
          max_concurrent_positions?: number | null
          max_consecutive_losses?: number | null
          max_daily_exposure_usd?: number | null
          max_daily_loss_usd?: number | null
          max_daily_trades?: number | null
          max_drawdown_pct?: number
          max_loss_per_trade_usd?: number | null
          max_position_size_usd?: number | null
          max_slippage_pct?: number | null
          max_total_exposure_usd?: number | null
          min_cash_reserve_pct?: number
          order_duration?: string
          order_types?: string[]
          pause_on_consecutive_losses?: boolean
          pause_on_max_daily_loss?: boolean
          pause_on_peak_drawdown?: boolean
          peak_equity_usd?: number | null
          per_trade_amount_usd?: number | null
          percent_of_capital?: number | null
          perm_close_positions?: boolean
          perm_execute_strategies?: boolean
          perm_manage_protective?: boolean
          perm_modify_orders?: boolean
          perm_open_positions?: boolean
          permissions_confirmed?: boolean
          position_sizing_method?: string
          provider_choice?: string
          reserve_balance_usd?: number | null
          strategy_actions?: string[]
          suspended_agents?: number[]
          suspended_providers?: string[]
          suspended_strategies?: string[]
          total_capital_usd?: number | null
          updated_at?: string
          user_id?: string
          withdrawals_locked?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "unified_trading_configs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          granted_at: string
          granted_by: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      venue_nonces: {
        Row: {
          last_nonce: number
          scope: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          last_nonce?: number
          scope: string
          updated_at?: string
        }
        Update: {
          last_nonce?: number
          scope?: string
          updated_at?: string
        }
        Relationships: []
      }
      wallet_link_history: {
        Row: {
          address: string
          event_key: string
          id: string
          linked_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address: string
          event_key: string
          id?: string
          linked_at?: string
          user_id: string
        }
        Update: {
          address?: string
          event_key?: string
          id?: string
          linked_at?: string
          user_id?: string
        }
        Relationships: []
      }
      wallet_links: {
        Row: {
          address: string
          chain_id: number
          user_id: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          chain_id?: number
          user_id: string
          verified_at?: string
        }
        Update: {
          address?: string
          chain_id?: number
          user_id?: string
          verified_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      arm_strategy: {
        Args: { _strategy_id: string; _user_id: string }
        Returns: boolean
      }
      bind_agent: {
        Args: {
          p_address: string
          p_agent: number
          p_token: number
          p_tx: string
          p_uri: string
          p_user: string
        }
        Returns: string
      }
      bind_agent_via: {
        Args: {
          p_address: string
          p_agent: number
          p_token: number
          p_tx: string
          p_uri: string
          p_user: string
          p_via: string
        }
        Returns: string
      }
      candle_coverage: {
        Args: Record<PropertyKey, never>
        Returns: {
          candles: number
          latest: string
          pair: string
          since: string
        }[]
      }
      candle_series: {
        Args: { p_from?: string; p_interval: number; p_pair: string }
        Returns: Json
      }
      choose_temp_paper_strategy: {
        Args: { _assignment_id: string; _strategy_id: string; _user_id: string }
        Returns: boolean
      }
      claim_bell_scan_attempt: {
        Args: { p_slot: string; p_trigger: string }
        Returns: string
      }
      claim_desk_run: {
        Args: { _token: string; _user_id: string }
        Returns: boolean
      }
      claim_grok_relay_work: {
        Args: { p_message_id: number }
        Returns: boolean
      }
      claim_help_desk_message: {
        Args: { p_identity_hash: string; p_limit: number }
        Returns: boolean
      }
      claim_kraken_read: {
        Args: { _lease_seconds: number; _scope: string }
        Returns: boolean
      }
      claim_mail_test: { Args: { p_key_hash: string }; Returns: boolean }
      claim_order_decision: {
        Args: { p_token: string; p_user_id: string }
        Returns: boolean
      }
      claim_robinhood_mcp_refresh: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      claim_suggestion_research: {
        Args: { _token: string; _user_id: string }
        Returns: boolean
      }
      consume_robinhood_mcp_state: {
        Args: { p_browser_hash: string; p_hash: string }
        Returns: {
          browser_hash: string
          client_id: string
          created_at: string
          expires_at: string
          metadata: NonNullable<Json>
          redirect_uri: string
          state_hash: string
          user_id: string
          verifier_enc: string
        }[]
        SetofOptions: {
          from: "*"
          to: "robinhood_mcp_pending"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      consume_siwe_nonce: {
        Args: { _expires_at: string; _nonce: string }
        Returns: boolean
      }
      decide_review_suggestion: {
        Args: {
          _action: string
          _config?: Json
          _review_id: string
          _source_candidate_id?: string
          _suggestion?: Json
          _suggestion_index: number
          _user_id: string
        }
        Returns: string
      }
      finish_desk_run: {
        Args: {
          _assignment_id: string
          _reason: string
          _status: string
          _token: string
          _user_id: string
        }
        Returns: boolean
      }
      go_live: {
        Args: {
          _audit: Json
          _auto_exit: boolean
          _strategy_id: string
          _user_id: string
          _venue: string
        }
        Returns: boolean
      }
      go_paper: {
        Args: {
          _audit: Json
          _strategy_id: string
          _user_id: string
          _venue: string
        }
        Returns: boolean
      }
      grok_relay_thread_heads: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          id: number
          thread: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      ingest_strategy_check_report: { Args: { payload: Json }; Returns: string }
      live_leaderboard: {
        Args: Record<PropertyKey, never>
        Returns: {
          live_xp: number
          placed_trades: number
          token_id: number
        }[]
      }
      next_venue_nonce: {
        Args: { _floor: number; _scope: string }
        Returns: number
      }
      record_directive_notify: {
        Args: { p_at: string; p_request_id: string; p_sent: boolean }
        Returns: undefined
      }
      refresh_order_decision: {
        Args: { p_token: string; p_user_id: string }
        Returns: boolean
      }
      release_order_decision: {
        Args: { p_token: string; p_user_id: string }
        Returns: undefined
      }
      stop_live: { Args: { _audit: Json; _user_id: string }; Returns: boolean }
      transition_implementation_directive: {
        Args: {
          p_commit_sha: string
          p_note: string
          p_request_id: string
          p_status: string
        }
        Returns: {
          attempts: number
          body: string
          commit_sha: string | null
          created_at: string
          id: number
          implemented_at: string | null
          last_error: string | null
          last_notified_at: string | null
          last_notify_attempt_at: string | null
          notify_attempts: number
          picked_up_at: string | null
          request_id: string
          source_message_id: number
          status: string
          thread: string
          title: string | null
          updated_at: string
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "implementation_directives"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      v14_account_board: {
        Args: { p_from: string; p_pool: string; p_until: string }
        Returns: {
          account_id: string
          all_time_points: number
          period_points: number
          research: boolean
        }[]
      }
      v14_begin_research_cycle: { Args: { p_at: string }; Returns: string }
      v14_close_trade: {
        Args: {
          p_fee: number
          p_forced?: string
          p_price: number
          p_trade: string
        }
        Returns: number
      }
      v14_observe_holdings: {
        Args: { p_count: number; p_source: string; p_user: string }
        Returns: {
          epoch: number
          held_count: number | null
          live_approved: boolean
          live_unlock: boolean
          read_at: string | null
          source: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "holder_ownership_state"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      v14_open_paper: {
        Args: {
          p_fee: number
          p_key: string
          p_price: number
          p_qty: number
          p_strategy: string
          p_strategy_max?: number
          p_symbol: string
          p_user: string
          p_venue: string
        }
        Returns: string
      }
      v14_open_research: {
        Args: {
          p_fee: number
          p_key: string
          p_price: number
          p_qty: number
          p_run: string
          p_strategy: string
          p_symbol: string
          p_venue: string
        }
        Returns: string
      }
      v14_promotion: {
        Args: {
          p_rank: string
          p_related: boolean
          p_token: number
          p_user: string
        }
        Returns: number
      }
      v14_public_boards: {
        Args: { p_at: string }
        Returns: {
          account_label: string
          all_time_points: number
          period_points: number
          pool: string
        }[]
      }
      v14_watch_owner: {
        Args: { p_address: string; p_token: number; p_user: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user" | "super_admin" | "support"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user", "super_admin", "support"],
    },
  },
} as const
