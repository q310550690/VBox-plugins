// SPDX-License-Identifier: GPL-3.0-only
// Actor ranking service (App cell/change endpoint).
import { actorRankRequest } from '../api/endpoints'
import { getActorRankBoard, parseActorRankPage } from '../api/actors'
import type { ActorRankCursor, ActorRankPage } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export async function loadActorRankPage(
  http: HttpFn,
  boardKey: string,
  cursor: ActorRankCursor | null = null,
  now = Date.now(),
): Promise<ActorRankPage> {
  const board = getActorRankBoard(boardKey)
  const root = await signedAppSpec(http, actorRankRequest(board.selector, cursor || undefined), now, '演员榜接口')
  return parseActorRankPage(root, board.key, cursor)
}
