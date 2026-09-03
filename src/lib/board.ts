import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { deskBoard } from "@/lib/market.functions";
import type { DeskBoard } from "@/domain/board";
import { useAuth } from "@/lib/auth";

/**
 * The live board. One read of the venue per minute, shared by every surface
 * through the query cache so two panels can never show two different books.
 */
export function useDeskBoard() {
  const { user, ready } = useAuth();
  const fetchBoard = useServerFn(deskBoard);

  return useQuery<DeskBoard>({
    queryKey: ["desk-board"],
    queryFn: () => fetchBoard(),
    enabled: ready && !!user,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
}

export const EMPTY_BOARD = "No priceable markets on the board right now.";
