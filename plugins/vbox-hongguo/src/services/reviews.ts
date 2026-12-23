// SPDX-License-Identifier: GPL-3.0-only
// Series-level reviews orchestration (signed App request + pure parser).
import { seriesReviewsRequest } from '../api/endpoints'
import { parseSeriesReviews } from '../api/reviews'
import type { SeriesReviewPage } from '../api/types'
import type { HttpFn } from '../protocol/types'
import { signedAppSpec } from './app-request'

export async function loadSeriesReviews(
  http: HttpFn,
  seriesId: string,
  offset = 0,
  now = Date.now(),
): Promise<SeriesReviewPage> {
  const root = await signedAppSpec(http, seriesReviewsRequest(seriesId, offset), now, '剧评接口')
  return parseSeriesReviews(root, seriesId, offset)
}
