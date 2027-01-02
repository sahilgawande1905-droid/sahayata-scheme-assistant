import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router as gw2_router
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import init_db
from app.db.seed import seed_database

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    conn = init_db()
    try:
        seed_database(conn)
    finally:
        conn.close()
    yield


app = FastAPI(
    title="GW-2 Plain-Language Scheme Discovery & Application Readiness Assistant",
    version="0.1.0",
    lifespan=lifespan,
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled internal error (%s)", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An internal error occurred.",
            "disclaimer": MANDATORY_DISCLAIMER,
        },
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["Content-Type", "Authorization", "X-Session-Token", "Accept"],
    expose_headers=["X-Session-Token"],
)

app.include_router(gw2_router)
