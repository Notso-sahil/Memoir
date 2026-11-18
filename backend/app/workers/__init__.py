"""Memoir Background & ProcessPool Workers."""

import logging
from concurrent.futures import ProcessPoolExecutor

logger = logging.getLogger("memoir.workers")

_process_pool: ProcessPoolExecutor | None = None


def get_process_pool(max_workers: int = 2) -> ProcessPoolExecutor:
    """Returns singleton ProcessPoolExecutor for CPU-bound image/video processing."""
    global _process_pool
    if _process_pool is None:
        _process_pool = ProcessPoolExecutor(max_workers=max_workers)
        logger.info("Initialized ProcessPoolExecutor with %d workers.", max_workers)
    return _process_pool


def shutdown_process_pool(wait: bool = False, cancel_futures: bool = True) -> None:
    """Gracefully terminates worker processes on server shutdown."""
    global _process_pool
    if _process_pool is not None:
        logger.info("Shutting down ProcessPoolExecutor...")
        _process_pool.shutdown(wait=wait, cancel_futures=cancel_futures)
        _process_pool = None
        logger.info("ProcessPoolExecutor shut down successfully.")
