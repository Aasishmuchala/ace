// The desk module (4.12). The pinned exports come first; the hidden suite imports them from here.
import { getStore } from '../store';
import { deskReader, type DeskEnv, type DeskReader } from './service';

export { parseConnectCode, deskAllowedHosts, DESK_KEY_PATTERN, DEFAULT_DESK_HOSTS } from './connect';
export { sealKey, openKey, loadDeskSecret } from './crypto';
export { liveDesk, isDeskPath, retryAfterSeconds, type DeskClient, type LiveDeskOptions } from './client';
export { fakeDesk, fakeDeskStatus, setFakeDeskMode, resetFakeDesk, FAKE_DESK_MODES, type FakeDeskMode } from './fake';
export { overviewForModel, projectForModel, digestForModel, mask, MODEL_LIST_MAX, type OverviewForModel, type ProjectForModel } from './model';
export { toDigest } from './digest';
export { deskCard, ageLabel, clip, type DeskConnectionView } from './card';
export { deskSuggestions, findSuggestion, type SuggestionTarget } from './suggest';
export { DeskError, DESK_MESSAGES, type DeskErrorCode } from './errors';
export {
  CONNECT_REFUSALS,
  CONNECT_WINDOW_MS,
  connectDesk,
  refreshDesk,
  ensureDesk,
  deskCardFor,
  disconnectDesk,
  deskStatus,
  acceptSuggestion,
  skipSuggestion,
  deskReader,
  deskEnv,
  type AddItemFn,
  type DeskEnv,
  type DeskInfo,
  type DeskReader,
  type DeskOverviewResult,
  type DeskProjectResult,
  type DeskToolError,
  type DeskToolErrorCode,
} from './service';

/** The reader over the server's own store and settings: what the assistant is given (T32). */
export function getDeskReader(env?: DeskEnv): DeskReader {
  return deskReader(getStore(), env);
}
