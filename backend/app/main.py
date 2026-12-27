from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as gw2_router
from app.db.database import init_db
from app.db.seed import seed_database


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

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(gw2_router)
