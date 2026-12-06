/** awaits a redis command, a failure is logged with the given name before it is passed on */
export async function logged<T>(name: string, command: Promise<T>): Promise<T> {
  try {
    return await command;
  } catch (err) {
    console.error(name, err);
    throw err;
  }
}
