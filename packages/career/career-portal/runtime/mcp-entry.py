"""Launch pinned JobFindsMe MCP with JSON normalization for get_jobs details.

Upstream 0.12.4 returns a Pydantic JobDetails object from the get_jobs
handler without an output schema. Normalize that result at the handler
boundary before the registry builds its JSON text response.
"""
from jobfindsme.mcp import tools

_original_get_jobs = tools.get_jobs


def serialized_get_jobs(core, request):
    text, value = _original_get_jobs(core, request)
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return text, value


tools.get_jobs = serialized_get_jobs

if __name__ == "__main__":
    from jobfindsme.mcp.server import main
    main()
