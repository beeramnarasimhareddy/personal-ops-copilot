import 'dotenv/config';
import OpenAI from 'openai';
import { z } from 'zod';    


if(!process.env.LLM_API_KEY) {
  throw new Error('LLM_API_KEY is not set in the environment variables.');
}


const client = new OpenAI({
  baseURL: process.env.LLM_BASE_URL,
  apiKey: process.env.LLM_API_KEY,
});


const MODEL = process.env.LLM_MODEL || 'gemini-3.5-flash-lite';


interface Task {
  id: string;
  title: string;
  status: 'pending' | 'done';
  priority: 'low' | 'medium' | 'high';
}

const TASKS: Task[] = [
  { id: '1', title: 'Review RN 0.82 16KB APK alignment', status: 'pending', priority: 'high' },
  { id: '2', title: 'Update LinkedIn headline', status: 'done', priority: 'low' },
  { id: '3', title: 'Build Lesson 1 Agent Loop', status: 'pending', priority: 'high' },
  { id: '4', title: 'Practice 2 sliding window problems', status: 'pending', priority: 'medium' },
];



const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_tasks',
      description: 'Fetch the user’s personal tasks, optionally filtered by status and/or priority.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['pending', 'done'] },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_current_time',
      description: 'Get the current ISO timestamp and day of the week.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
];


const GetTasksSchema = z.object({
  status: z.enum(['pending', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
});

function executeTool(name: string, rawArgs: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs || '{}');
  } catch {
    return { error: 'Invalid JSON arguments provided by model.' };
  }

  switch (name) {
    case 'get_tasks': {
      const validation = GetTasksSchema.safeParse(parsed);
      if (!validation.success) {
        return { error: 'Invalid arguments for get_tasks', details: validation.error.flatten() };
      }
      const { status, priority } = validation.data;
      const filtered = TASKS.filter(
        t => (!status || t.status === status) && (!priority || t.priority === priority)
      );
      return { count: filtered.length, tasks: filtered };
    }

    case 'get_current_time': {
      const now = new Date();
      return {
        iso: now.toISOString(),
        dayOfWeek: now.toLocaleDateString('en-US', { weekday: 'long' }),
      };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}



async function runAgent(userPrompt: string): Promise<string> {
  const MAX_STEPS = 5;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content: 'You are Personal Ops Copilot. Use tools for live tasks and time; never invent task data.',
    },
    { role: 'user', content: userPrompt },
  ];

  for (let step = 1; step <= MAX_STEPS; step++) {
    console.log(`\n[Step ${step}] Calling LLM...`);

    const response = await client.chat.completions.create({
      model: MODEL,
      messages,
      tools,
      tool_choice: 'auto',
    });

    const assistantMsg = response.choices[0]?.message;
    if (!assistantMsg) {
      throw new Error('LLM returned an empty response');
    }

    // 1. Append assistant reply (text OR tool_calls) so conversation history stays complete
    messages.push(assistantMsg);

    // 2. If the model did not request any tools, we have our final answer
    if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
      console.log('[Done]');
      return assistantMsg.content ?? '';
    }

    // 3. Execute every requested tool and feed results back with matching tool_call_id
    for (const toolCall of assistantMsg.tool_calls) {
      if (toolCall.type !== 'function') continue;

      console.log(`[Step ${step}] Tool -> ${toolCall.function.name}(${toolCall.function.arguments})`);
      const toolResult = executeTool(toolCall.function.name, toolCall.function.arguments);

      messages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: JSON.stringify(toolResult),
      });
    }
  }

  return 'Reached maximum reasoning steps without a final answer.';
}


runAgent('What high-priority pending tasks do I have, and what day of the week is it today?')
  .then(answer => console.log('\nFINAL ANSWER:\n', answer))
  .catch(console.error);