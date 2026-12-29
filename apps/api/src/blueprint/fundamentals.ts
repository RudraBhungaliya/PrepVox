import { hasMetric, listClaims, mentionsSkill, skillLines, type Difficulty, type JobMatch, type ResumeProfile } from '@prepvox/shared';

type Entry = { question: string; rubric: string[]; deeper: string };
/** The first question covers the basics; the second suits mid-level and senior candidates. */
type Topic = { name: string; also?: string[]; basic: Entry; advanced: Entry };

const e = (question: string, deeper: string, ...rubric: string[]): Entry => ({ question, deeper, rubric });

const TOPICS: Topic[] = [
  {
    name: 'JavaScript',
    basic: e('What is a closure in JavaScript, and where have you used one?', 'How can a closure cause a memory leak?', 'A function keeps access to variables from the scope where it was defined', 'Gives a practical use such as callbacks or private state'),
    advanced: e('How does the JavaScript event loop decide whether a promise callback or a timer runs first?', 'What happens to the page if promises keep queueing more promises?', 'Microtasks such as promise callbacks run before the next macrotask', 'Timers wait in the task queue until the call stack is empty'),
  },
  {
    name: 'TypeScript',
    basic: e('In TypeScript, what is the difference between any and unknown?', 'What does TypeScript check at runtime?', 'any turns off type checking', 'unknown must be narrowed before it is used'),
    advanced: e('What does structural typing mean in TypeScript, and when can it surprise you?', 'How would you stop two ids of the same type being mixed up?', 'Types are compatible when their shape matches, not their name', 'Gives a case where unrelated types are accepted, or excess property checks'),
  },
  {
    name: 'React',
    basic: e('In React, what causes a component to render again?', 'What are keys for in a list?', 'State changes, parent renders and context changes trigger a render', 'Rendering is separate from changing the DOM'),
    advanced: e('When does an effect in React run, and what goes wrong if its dependencies are incomplete?', 'When should you not use an effect at all?', 'Effects run after render when a dependency has changed', 'Missing dependencies leave stale values from an earlier render', 'Mentions the cleanup function'),
  },
  {
    name: 'Next.js',
    basic: e('In Next.js, what is the difference between rendering on the server and in the browser?', 'What is hydration?', 'Server rendering sends finished HTML before JavaScript loads', 'Compares first load, SEO or interactivity'),
    advanced: e('What can a server component in Next.js do that a client component cannot, and the other way round?', 'How do you decide where to draw the line between them?', 'Server components read data directly and send no JavaScript', 'Client components handle state, effects and browser events'),
  },
  {
    name: 'Node.js',
    basic: e('Node.js runs JavaScript on one thread. How does it handle many requests at once?', 'What kind of work would still block it?', 'Input and output is non-blocking and handled by the event loop', 'CPU-heavy work blocks the thread'),
    advanced: e('What happens to a Node.js server if one request runs a slow calculation, and how would you fix it?', 'How would you spot event loop delay in production?', 'The event loop is blocked, so every request waits', 'Moves the work to worker threads, another process or a queue'),
  },
  {
    name: 'Express',
    basic: e('What is middleware in Express, and why does its order matter?', 'How does Express handle an error thrown in a handler?', 'Functions run in sequence with the request, response and next', 'Order decides what has run, such as authentication before routes'),
    advanced: e('How would you structure error handling across a large Express app?', 'How do you avoid leaking internal details to clients?', 'A central error-handling middleware with four arguments', 'Separates expected errors from unexpected failures'),
  },
  {
    name: 'Python',
    basic: e('In Python, what is the difference between a list and a tuple, and when does it matter?', 'Why can a tuple be a dictionary key when a list cannot?', 'Lists are mutable and tuples are immutable', 'Links it to hashing, safety or intent'),
    advanced: e('What is the global interpreter lock in Python, and how does it affect your choice between threads and processes?', 'Where does async fit in?', 'In standard builds, only one thread runs Python bytecode at a time', 'Threads suit input and output, processes suit CPU-bound work'),
  },
  {
    name: 'Java',
    basic: e('In Java, what is the difference between comparing with double equals and with the equals method?', 'Why must hashCode change when you override equals?', 'Double equals compares references for objects', 'The equals method compares content when overridden'),
    advanced: e('How does garbage collection in Java decide what to free, and when does it hurt performance?', 'How would you investigate long pauses?', 'Objects that are no longer reachable are collected', 'Explains generations or pause times'),
  },
  {
    name: 'Go',
    also: ['Golang'],
    basic: e('What is a goroutine, and how is it different from an operating system thread?', 'What happens if a goroutine never finishes?', 'Goroutines are lightweight and scheduled by the Go runtime onto threads', 'Mentions a small growing stack or low cost'),
    advanced: e('When would you use a channel in Go, and when a mutex?', 'How do goroutine leaks happen, and how do you find them?', 'Channels pass data or ownership between goroutines', 'A mutex protects shared state', 'Mentions deadlocks, leaks or the race detector'),
  },
  {
    name: 'C++',
    basic: e('In C++, what is the difference between a pointer and a reference?', 'What is a dangling reference?', 'A pointer can be null or reassigned', 'A reference is an alias that must be bound to an object'),
    advanced: e('What does RAII mean in C++, and how do smart pointers use it?', 'When would you choose shared ownership over unique ownership?', 'Resources are released by destructors when scope ends', 'unique_ptr has a single owner and shared_ptr counts references'),
  },
  {
    name: 'Rust',
    basic: e('What problem does ownership solve in Rust?', 'What does borrowing add to that?', 'Each value has one owner and is dropped when the owner leaves scope', 'Memory safety without a garbage collector'),
    advanced: e('Why does Rust allow many shared references or one mutable reference, but not both?', 'When would you reach for interior mutability?', 'Prevents data races and invalidated references', 'The borrow checker enforces it at compile time'),
  },
  {
    name: 'PostgreSQL',
    also: ['Postgres', 'MySQL', 'SQL', 'SQLite'],
    basic: e('How does a database index speed up a query, and what does it cost you?', 'Why might the database ignore an index you created?', 'An index such as a B-tree avoids scanning the whole table', 'Indexes slow writes and use storage'),
    advanced: e('Two transactions update the same row at the same time. What can go wrong, and how does the database protect you?', 'What would you change to prevent a deadlock?', 'Lost updates or inconsistent reads', 'Isolation levels, row locks or optimistic version checks'),
  },
  {
    name: 'MongoDB',
    also: ['Mongo', 'Mongoose'],
    basic: e('In MongoDB, when would you embed data in a document, and when would you reference it?', 'What happens when an embedded array keeps growing?', 'Embed data that is read together and stays bounded', 'Reference data that is shared or grows without limit'),
    advanced: e('How does the order of fields in a compound index matter in MongoDB?', 'How would you check whether a query uses the index?', 'Queries can use a prefix of the index', 'Equality fields before sort and range fields'),
  },
  {
    name: 'Redis',
    basic: e('Why is Redis fast, and what do you risk by keeping data in it?', 'What does an expiry time give you?', 'Data is held in memory', 'Data can be lost or evicted unless persistence is configured'),
    advanced: e('How do you keep a Redis cache from serving stale data, and what is a cache stampede?', 'How would you handle one extremely hot key?', 'Expiry or deleting keys when the data changes', 'Many requests miss at once and overload the database'),
  },
  {
    name: 'Kafka',
    basic: e('What is a partition in Kafka, and why does it matter for ordering?', 'What is a consumer group?', 'Topics are split into partitions that are read in parallel', 'Order is guaranteed only within a partition'),
    advanced: e('What does at-least-once delivery mean in Kafka, and what must your consumer do about it?', 'What happens during a rebalance?', 'A message can be delivered more than once', 'Consumers must be idempotent or remove duplicates', 'Relates it to when offsets are committed'),
  },
  {
    name: 'Docker',
    basic: e('What is the difference between a Docker image and a container?', 'How is a container different from a virtual machine?', 'An image is a read-only template and a container is a running instance', 'Containers share the host kernel'),
    advanced: e('How do layers in a Docker image affect build speed and size?', 'How would you shrink a very large image?', 'Each instruction creates a cached layer', 'Order instructions so dependencies are cached before code', 'Mentions multi-stage builds'),
  },
  {
    name: 'Kubernetes',
    also: ['K8s'],
    basic: e('What is a pod in Kubernetes, and what does a deployment add to it?', 'What does a service do?', 'A pod is the smallest unit that runs containers', 'A deployment keeps replicas running and handles rollouts'),
    advanced: e('What is the difference between a readiness probe and a liveness probe in Kubernetes?', 'How can a bad liveness probe cause an outage?', 'Readiness controls whether a pod receives traffic', 'Failed liveness restarts the container'),
  },
  {
    name: 'AWS',
    basic: e('In AWS, when would you choose Lambda over an EC2 server?', 'What is a cold start?', 'Lambda suits short, event-driven or uneven work', 'EC2 suits long-running work or control over the machine'),
    advanced: e('How do IAM roles in AWS improve on access keys stored in an app?', 'How would you limit what a stolen credential can do?', 'Roles give temporary credentials that rotate', 'Least privilege limits the damage'),
  },
  {
    name: 'GraphQL',
    basic: e('What problem does GraphQL solve compared with a REST API?', 'What do you give up by using it?', 'Clients ask for exactly the fields they need', 'Caching or query cost becomes harder'),
    advanced: e('What is the N plus one problem in GraphQL, and how do you fix it?', 'How do you stop one query from being too expensive?', 'Each parent triggers a separate query for its children', 'Batch requests with a data loader'),
  },
  {
    name: 'REST',
    also: ['REST APIs', 'RESTful APIs', 'REST API'],
    basic: e('In a REST API, what is the difference between PUT, PATCH and POST?', 'Which of them are safe to retry?', 'PUT replaces, PATCH changes part and POST creates', 'PUT is idempotent and POST is not'),
    advanced: e('How would you make a REST endpoint that creates a payment safe to retry?', 'Where would you store the keys, and for how long?', 'The client sends an idempotency key', 'The server returns the stored result for a repeated key'),
  },
  {
    name: 'FastAPI',
    also: ['Flask', 'Django'],
    basic: e('In a Python web framework, what happens between a request arriving and your function running?', 'Where would you check that a user is signed in?', 'Routing, middleware and validation happen before the handler', 'Explains how input is parsed or validated'),
    advanced: e('When does making a Python web handler async help, and when does it make things worse?', 'How would you call a blocking library from one?', 'Async helps while waiting for input and output', 'Blocking calls stall the event loop'),
  },
  {
    name: 'Spring Boot',
    also: ['Spring'],
    basic: e('What is dependency injection in Spring Boot, and why is it useful?', 'What scope does a bean have by default?', 'The container creates objects and supplies their dependencies', 'Makes code easier to test and swap'),
    advanced: e('How does a transactional method work in Spring Boot, and when does the annotation silently do nothing?', 'What does propagation control?', 'A proxy wraps the method in a transaction', 'Calls within the same class bypass the proxy'),
  },
  {
    name: 'WebSockets',
    also: ['WebSocket', 'Socket.IO'],
    basic: e('How is a WebSocket different from a normal HTTP request?', 'When would polling be good enough?', 'The connection stays open and both sides can send', 'Starts with an HTTP upgrade'),
    advanced: e('How would you scale WebSocket connections across several servers?', 'How does a client recover messages it missed?', 'Each connection lives on one server', 'Servers share messages through pub/sub or a broker'),
  },
  {
    name: 'PyTorch',
    also: ['TensorFlow', 'Keras'],
    basic: e('What happens in one training step of a neural network?', 'Why do we shuffle the data?', 'A forward pass computes the loss', 'Backpropagation computes gradients and the optimizer updates weights'),
    advanced: e('Your training loss keeps falling but validation loss is rising. What is happening, and what would you try?', 'How would you check for data leakage?', 'The model is overfitting', 'Regularization, more data, early stopping or a smaller model'),
  },
  {
    name: 'scikit-learn',
    also: ['Machine Learning', 'XGBoost'],
    basic: e('Why do we split data into training, validation and test sets?', 'What goes wrong if you tune on the test set?', 'Measures how well a model generalizes to unseen data', 'Validation is for tuning and test is for the final estimate'),
    advanced: e('Your classifier is 99 percent accurate on fraud data. Why might that be meaningless?', 'How would you choose the decision threshold?', 'The classes are imbalanced', 'Uses precision and recall instead of accuracy'),
  },
  {
    name: 'LangChain',
    also: ['RAG', 'LLM', 'LLMs', 'LangGraph', 'pgvector', 'Pinecone'],
    basic: e('What is retrieval augmented generation, and what problem does it solve?', 'What makes a good chunk size?', 'Relevant documents are retrieved and added to the prompt', 'Reduces invented answers or adds private and recent data'),
    advanced: e('How do you tell whether a wrong answer from a retrieval system is a retrieval problem or a generation problem?', 'How would you measure it over time?', 'Checks whether the right document was retrieved', 'Evaluates retrieval and answers separately'),
  },
  {
    name: 'Git',
    also: ['GitHub'],
    basic: e('In Git, what is the difference between merging and rebasing?', 'When is rebasing a bad idea?', 'Merge keeps both histories and adds a commit', 'Rebase rewrites commits onto a new base'),
    advanced: e('A bad commit reached the main branch in Git and others have pulled it. How do you undo it?', 'How would you find which commit caused a bug?', 'Revert adds a new commit that undoes the change', 'Avoids rewriting shared history'),
  },
  {
    name: 'HTML',
    also: ['CSS', 'Tailwind', 'Tailwind CSS'],
    basic: e('In CSS, when would you use flexbox and when would you use grid?', 'How does the browser decide which rule wins?', 'Flexbox lays out in one dimension', 'Grid lays out rows and columns together'),
    advanced: e('What makes a web page usable with only a keyboard or a screen reader?', 'How would you test it?', 'Semantic elements and labels', 'Visible focus and a logical order'),
  },
];

const GENERIC: Omit<Topic, 'name'> = {
  basic: e('What problem does {skill} solve, and how does it work at a high level?', 'What is a common mistake people make with {skill}?', 'Explains what {skill} is for in plain words', 'Describes how it works, not just that it was used'),
  advanced: e('When is {skill} the wrong choice, and what would you use instead?', 'What limit of {skill} have you run into?', 'Names a real limitation of {skill}', 'Compares it with a specific alternative'),
};

export type Fundamental = Entry & { skill: string; sourceClaim: string };

/**
 * Basics to ask about, drawn only from technologies on the resume. Skills the job wants come
 * first, then those with the most evidence behind them.
 */
export function pickFundamentals(profile: ResumeProfile, difficulty: Difficulty, job: JobMatch | null): Fundamental[] {
  const lines = skillLines(profile);
  const claims = listClaims(profile);
  const listed = profile.skills.flatMap((g) => g.items.map((i) => i.name));
  const names = [...new Set([...listed, ...profile.projects.flatMap((p) => p.stack)])];

  const picked = new Map<string, Fundamental & { weight: number }>();
  for (const name of names) {
    const known = TOPICS.find((t) => [t.name, ...(t.also ?? [])].some((n) => mentionsSkill(name, n)));
    const topic = known ?? GENERIC;
    const key = known?.name ?? name;
    const skill = name.replace(/\s*\(.*\)$/, '');
    const evidence = claims.filter((c) => mentionsSkill(c.text, skill));
    const inProject = claims.find((c) => c.stack.some((s) => mentionsSkill(s, skill)));
    const sourceClaim = lines.find((l) => mentionsSkill(l, skill)) ?? evidence[0]?.text ?? inProject?.text;
    if (!sourceClaim) continue;
    const weight =
      (job?.matched.some((s) => mentionsSkill(name, s)) ? 8 : 0) +
      (known ? 4 : 0) +
      (evidence.some((c) => hasMetric(c.text)) ? 2 : 0) +
      (evidence.length || inProject ? 1 : 0);
    if ((picked.get(key)?.weight ?? -1) >= weight) continue;
    const entry = difficulty === 'NEW_GRAD' ? topic.basic : topic.advanced;
    const fill = (text: string) => text.replaceAll('{skill}', skill);
    picked.set(key, { skill, sourceClaim, weight, question: fill(entry.question), deeper: fill(entry.deeper), rubric: entry.rubric.map(fill) });
  }
  return [...picked.values()].sort((a, b) => b.weight - a.weight);
}
