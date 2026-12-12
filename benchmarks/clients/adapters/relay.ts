import {
  commitMutation,
  createOperationDescriptor,
  Environment,
  fetchQuery,
  getFragment,
  getRequest,
  getSingularSelector,
  Network,
  RecordSource,
  Store,
} from 'relay-runtime';
import detail, { type CardDetailQuery } from './__generated__/CardDetailQuery.graphql.ts';
import mutation, { type CardRenameMutation } from './__generated__/CardRenameMutation.graphql.ts';
import fragment, { type Card_summary$data } from './__generated__/Card_summary.graphql.ts';
import type { Create } from './api.js';
export const create: Create = (send, snapshot) => {
  const source = new RecordSource(snapshot ? JSON.parse(snapshot) : undefined);
  const env = new Environment({
    network: Network.create(async (request, variables) => {
      const { data, errors } = await send(request.text!, variables);
      if (errors?.length) throw errors[0];
      if (!data) throw Error('No data');
      return { data };
    }),
    store: new Store(source, { gcReleaseBufferSize: Infinity }),
  });
  function lookup(id: string) {
    const operation = createOperationDescriptor(getRequest(detail), { id });
    const data = env.lookup(operation.fragment).data;
    return env.lookup(getSingularSelector(getFragment(fragment), data?.card));
  }
  return {
    load: (id) =>
      fetchQuery<CardDetailQuery>(
        env,
        detail,
        { id },
        { fetchPolicy: 'store-or-network' },
      ).toPromise(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Relay returns untyped SelectorData for the generated fragment
    read: (id) => lookup(id).data as Card_summary$data,
    snapshot: () => JSON.stringify(source.toJSON()),
    subscribe(id, notify) {
      const sub = env.subscribe(lookup(id), notify);
      return () => sub.dispose();
    },
    rename: (id, title, optimistic) =>
      new Promise<boolean>((resolve) => {
        commitMutation<CardRenameMutation>(env, {
          mutation,
          variables: { id, title },
          ...(optimistic
            ? { optimisticUpdater: (store) => store.get(id)?.setValue(title, 'title') }
            : {}),
          onCompleted: (_, errors) => resolve(!errors?.length),
          onError: () => resolve(false),
        });
      }),
  };
};
