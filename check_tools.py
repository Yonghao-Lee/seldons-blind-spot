"""The two tool checks: one Haiku answer, and one d3 choice with probabilities."""
import asyncio

import ollama
from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, ResultMessage, TextBlock, query


async def check_haiku():
    options = ClaudeAgentOptions(
        model="claude-haiku-5-5", tools=[], setting_sources=[], strict_mcp_config=True,
        system_prompt="You are a lighthouse keeper in a foggy harbour village.", max_turns=1,
    )
    async for message in query(prompt="Greet a visitor in one sentence.", options=options):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    print(f"Haiku ({message.model}): {block.text}")
        elif isinstance(message, ResultMessage):
            print(f"  error: {message.is_error}, {message.duration_ms} ms, cost ${message.total_cost_usd}")


def check_d3():
    response = ollama.systemone(
        model="d3:2b",
        state="Thick fog. A smuggler with a hidden crate sees the lighthouse keeper walking towards the cove.",
        questions={"move": {
            "type": "choice",
            "instructions": "What does the smuggler do next?",
            "criteria": {"hide": "Hide and wait", "run": "Run away with the crate", "talk": "Greet the keeper"},
        }},
    )
    answer = response.answers["move"]
    print(f"d3: {answer.choice}")
    for option, probability in answer.probabilities.items():
        print(f"  {option}: {probability:.2f}")


if __name__ == "__main__":
    check_d3()
    asyncio.run(check_haiku())
