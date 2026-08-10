import {
  GraphQLError,
  Kind,
  type ASTNode,
  type OperationDefinitionNode,
  type ValidationContext,
} from 'graphql';

export function depthLimit(maxDepth: number) {
  return (context: ValidationContext) => {
    const fragments = context
      .getDocument()
      .definitions.reduce<Record<string, ASTNode>>((acc, definition) => {
        if (definition.kind === Kind.FRAGMENT_DEFINITION) {
          acc[definition.name.value] = definition;
        }
        return acc;
      }, {});

    const measure = (node: ASTNode, depth: number, seen: Set<string>): number => {
      if (depth > maxDepth) {
        return depth;
      }

      switch (node.kind) {
        case Kind.FIELD: {
          if (node.selectionSet === undefined) {
            return depth;
          }
          return Math.max(
            ...node.selectionSet.selections.map((child) => measure(child, depth + 1, seen)),
          );
        }
        case Kind.FRAGMENT_SPREAD: {
          const name = node.name.value;

          if (seen.has(name)) {
            return depth;
          }
          const fragment = fragments[name];
          return fragment === undefined ? depth : measure(fragment, depth, new Set(seen).add(name));
        }
        case Kind.INLINE_FRAGMENT:
        case Kind.FRAGMENT_DEFINITION:
        case Kind.OPERATION_DEFINITION: {
          const selections = node.selectionSet?.selections ?? [];
          if (selections.length === 0) {
            return depth;
          }
          return Math.max(...selections.map((child) => measure(child, depth, seen)));
        }
        default:
          return depth;
      }
    };

    return {
      OperationDefinition(operation: OperationDefinitionNode) {
        const depth = measure(operation, 0, new Set());
        if (depth > maxDepth) {
          context.reportError(
            new GraphQLError(`Query exceeds maximum depth of ${maxDepth} (got ${depth}).`, {
              nodes: [operation],
              extensions: { code: 'QUERY_TOO_DEEP' },
            }),
          );
        }
      },
    };
  };
}
