import { mentions } from '@prepvox/shared';

type Topic = { label: string; terms: string[] };

/** Interview topics, and the resume terms that suggest them. */
const TOPICS: Topic[] = [
  { label: 'Caching', terms: ['Redis', 'Memcached', 'cache', 'caching', 'cached', 'CDN'] },
  { label: 'Messaging and streams', terms: ['Kafka', 'RabbitMQ', 'SQS', 'Pub/Sub', 'queue', 'queues', 'event-driven', 'BullMQ'] },
  { label: 'SQL and indexing', terms: ['PostgreSQL', 'Postgres', 'MySQL', 'SQL', 'SQLite', 'index', 'indexes', 'indexing', 'query'] },
  { label: 'NoSQL data modelling', terms: ['MongoDB', 'DynamoDB', 'Cassandra', 'Firestore', 'Firebase'] },
  { label: 'Distributed systems', terms: ['microservices', 'distributed', 'sharding', 'sharded', 'replication', 'gRPC', 'consensus'] },
  { label: 'Real-time systems', terms: ['WebSocket', 'WebSockets', 'WebRTC', 'real-time', 'realtime', 'Socket.IO'] },
  { label: 'API design', terms: ['REST', 'GraphQL', 'API', 'APIs', 'Express', 'FastAPI', 'Fastify', 'Django', 'Flask', 'Spring Boot', 'NestJS', 'Node.js'] },
  { label: 'Frontend performance', terms: ['React', 'Next.js', 'Vue', 'Angular', 'Svelte', 'bundle', 'Lighthouse', 'LCP'] },
  { label: 'Cloud and deployment', terms: ['AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'Lambda', 'GitHub Actions'] },
  { label: 'Machine learning', terms: ['PyTorch', 'TensorFlow', 'scikit-learn', 'XGBoost', 'model', 'models', 'training', 'CNN', 'YOLO', 'classifier'] },
  { label: 'LLM applications', terms: ['LLM', 'LLMs', 'RAG', 'LangChain', 'embeddings', 'OpenAI', 'Gemini', 'vector', 'pgvector', 'prompt'] },
  { label: 'Data pipelines', terms: ['Spark', 'Airflow', 'ETL', 'Flink', 'BigQuery', 'Snowflake', 'pipeline', 'pipelines', 'Pandas'] },
  { label: 'Security and auth', terms: ['OAuth', 'JWT', 'authentication', 'authorization', 'encryption', 'RBAC', 'SSO'] },
  { label: 'Mobile', terms: ['Android', 'iOS', 'Swift', 'Kotlin', 'Flutter', 'React Native'] },
  { label: 'Observability', terms: ['Prometheus', 'Grafana', 'Datadog', 'monitoring', 'tracing', 'alerting', 'OpenTelemetry'] },
];

const GENERIC = ['API', 'APIs', 'REST', 'SQL', 'LLM', 'LLMs', 'RAG', 'CNN', 'LCP', 'ETL'];

/** Proper technology names, used to recognise a stack that is only mentioned in prose. */
export const KNOWN_TECH = [
  'JavaScript', 'TypeScript', 'Python', 'Java', 'Go', 'Rust', 'C++', 'Ruby',
  ...TOPICS.flatMap((t) => t.terms).filter((term) => /[A-Z]/.test(term) && !GENERIC.includes(term)),
];

export function topicOf(text: string): { label: string; term: string } | null {
  for (const topic of TOPICS) {
    const term = topic.terms.find((t) => mentions(text, t));
    if (term) return { label: topic.label, term };
  }
  return null;
}

/** Topics ordered by how many lines mention them, naming the candidate's own technology. */
export function rankTopics(lines: string[]): string[] {
  return TOPICS.map((topic) => {
    const hits = lines.filter((l) => topic.terms.some((t) => mentions(l, t)));
    const named = topic.terms.filter((t) => /^[A-Z]/.test(t) && !GENERIC.includes(t) && lines.some((l) => mentions(l, t))).slice(0, 2);
    return { label: named.length ? `${topic.label} (${named.join(', ')})` : topic.label, count: hits.length };
  })
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((t) => t.label);
}
