import json
import logging
from datetime import datetime, timezone
from time import perf_counter
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException

from .domain import PlanningError


log = logging.getLogger("uvicorn.error")
CODES = {
    400: "invalid_request", 401: "session_required", 403: "forbidden", 404: "not_found",
    405: "method_not_allowed", 409: "conflict", 415: "unsupported_media_type",
    422: "invalid_data", 429: "too_many_requests", 500: "internal_error", 503: "database_unavailable",
}


def api_error(request, status, message, *, errors=None, headers=None):
    payload = {
        "code": CODES.get(status, "request_failed"), "message": message,
        "request_id": request.state.request_id,
    }
    if errors is not None:
        payload["field_errors"] = errors
    return JSONResponse(status_code=status, content=payload, headers=headers)


def configure_http(app):
    @app.middleware("http")
    async def request_context(request, call_next):
        request.state.request_id = uuid4().hex
        start = perf_counter()
        try:
            response = await call_next(request)
        except OperationalError:
            response = api_error(request, 503, "База данных временно недоступна. Повторите попытку.")
        except Exception as exc:
            log.error(json.dumps({
                "time": datetime.now(timezone.utc).isoformat(), "level": "error",
                "request_id": request.state.request_id, "error_type": type(exc).__name__,
            }))
            response = api_error(request, 500, "Ошибка сервера. Повторите попытку.")
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-ID"] = request.state.request_id
        route = request.scope.get("route")
        # Route templates and status codes omit all request values and personal data.
        log.info(json.dumps({
            "time": datetime.now(timezone.utc).isoformat(), "level": "info",
            "request_id": request.state.request_id, "method": request.method,
            "route": getattr(route, "path", "unmatched"), "status": response.status_code,
            "duration_ms": round((perf_counter() - start) * 1000, 1),
        }, ensure_ascii=False))
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        message = {"Not Found": "Страница не найдена", "Method Not Allowed": "Действие недоступно"}.get(exc.detail, exc.detail) if isinstance(exc.detail, str) else "Не удалось выполнить действие"
        return api_error(request, exc.status_code, message, headers=exc.headers)

    @app.exception_handler(PlanningError)
    async def planning_error(request, exc):
        return api_error(request, 422, str(exc))

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        errors = [{"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in exc.errors()]
        return api_error(request, 422, "Проверьте введённые данные", errors=errors)
