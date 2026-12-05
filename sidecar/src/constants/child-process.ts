/**
 * Kept from the child's stderr and printed when it dies unexpectedly. The stream
 * is drained whatever happens: left unread, a full pipe blocks the child itself.
 */
export const CHILD_STDERR_TAIL_BYTES = 2000;

/**
 * What a provider says of its child process, after the label that names it. An
 * agent runs out of process, so its death has to become an error rather than a
 * silence: nothing else would ever settle an in-flight request.
 */
export const CHILD_SPAWN_FAILED_MESSAGE = "failed to spawn";
export const CHILD_EXITED_MESSAGE = "exited";
