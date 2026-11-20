"""Supervisor: the daily sweep as a LangGraph state machine.

Market data → research → rebalancing → tax harvest → client notes → compliance → ledger
checkpoint. Each node is one agent. The graph only ever produces proposals: nothing here
can execute a trade, because execution needs a human on both sides.
"""
from typing import TypedDict

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from .. import ledger
from ..models import Proposal
from . import client_comms, rebalancer, research, sentinel, tax_harvester
from .base import run_agent


class SweepState(TypedDict, total=False):
    firm_id: str
    trigger: str
    market_instruments: int
    research: dict
    rebalance_proposals: list[str]
    tax_proposals: int
    notes_drafted: int
    sentinel: dict
    checkpoint: str | None


def _db(config: RunnableConfig) -> Session:
    return config["configurable"]["db"]


def _saved(node):
    """Commit after each stage, so that progress is visible and a late failure keeps earlier work."""
    def run(state: SweepState, config: RunnableConfig) -> SweepState:
        result = node(state, config)
        _db(config).commit()
        return result
    return run


def market_node(state: SweepState, config: RunnableConfig) -> SweepState:
    return {"market_instruments": research.advance_market(_db(config))}


def research_node(state: SweepState, config: RunnableConfig) -> SweepState:
    return {"research": research.sweep(_db(config), state["firm_id"], state["trigger"])}


def rebalance_node(state: SweepState, config: RunnableConfig) -> SweepState:
    proposals = rebalancer.sweep(_db(config), state["firm_id"], state["trigger"])
    return {"rebalance_proposals": [p.id for p in proposals]}


def tax_node(state: SweepState, config: RunnableConfig) -> SweepState:
    return {"tax_proposals": tax_harvester.sweep(_db(config), state["firm_id"], state["trigger"])["proposals_created"]}


def notes_node(state: SweepState, config: RunnableConfig) -> SweepState:
    db = _db(config)
    drafted = 0
    for proposal_id in state.get("rebalance_proposals", []):
        client_comms.explain(db, db.get(Proposal, proposal_id), state["trigger"])
        drafted += 1
    return {"notes_drafted": drafted}


def sentinel_node(state: SweepState, config: RunnableConfig) -> SweepState:
    return {"sentinel": sentinel.sweep(_db(config), state["firm_id"], state["trigger"])}


def checkpoint_node(state: SweepState, config: RunnableConfig) -> SweepState:
    cp = ledger.checkpoint(_db(config), state["firm_id"])
    return {"checkpoint": cp.merkle_root if cp else None}


def has_new_proposals(state: SweepState) -> str:
    return "notes" if state.get("rebalance_proposals") else "sentinel"


def build_graph():
    graph = StateGraph(SweepState)
    graph.add_node("market", _saved(market_node))
    graph.add_node("research", _saved(research_node))
    graph.add_node("rebalance", _saved(rebalance_node))
    graph.add_node("tax", _saved(tax_node))
    graph.add_node("notes", _saved(notes_node))
    graph.add_node("sentinel", _saved(sentinel_node))
    graph.add_node("checkpoint", _saved(checkpoint_node))
    graph.add_edge(START, "market")
    graph.add_edge("market", "research")
    graph.add_edge("research", "rebalance")
    graph.add_edge("rebalance", "tax")
    graph.add_conditional_edges("tax", has_new_proposals, {"notes": "notes", "sentinel": "sentinel"})
    graph.add_edge("notes", "sentinel")
    graph.add_edge("sentinel", "checkpoint")
    graph.add_edge("checkpoint", END)
    return graph.compile()


GRAPH = build_graph()


def run_daily_sweep(db: Session, firm_id: str, trigger: str = "manual") -> dict:
    with run_agent(db, firm_id, "orchestrator", trigger) as ctx:
        db.commit()  # shows the Supervisor as running straight away
        final = GRAPH.invoke({"firm_id": firm_id, "trigger": trigger}, {"configurable": {"db": db}})
        summary = {k: v for k, v in final.items() if k != "firm_id"}
        ctx.step("completed", "Daily sweep finished", **{k: str(v)[:100] for k, v in summary.items()})
        ctx.audit("sweep.completed", "", proposals=len(final.get("rebalance_proposals", [])),
                  tax_proposals=final.get("tax_proposals"), checkpoint=final.get("checkpoint"))
        ctx.output = summary
        return summary
