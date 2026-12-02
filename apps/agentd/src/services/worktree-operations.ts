import path from "node:path";

const repositoryOperations = new Map<string, Promise<unknown>>();

export async function withRepositoryOperation<T>(
  repositoryPath: string,
  operation: () => Promise<T>,
): Promise<T> {
  const key = path.resolve(repositoryPath);
  const previous = repositoryOperations.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  repositoryOperations.set(key, current);
  try {
    return await current;
  } finally {
    if (repositoryOperations.get(key) === current) {
      repositoryOperations.delete(key);
    }
  }
}
