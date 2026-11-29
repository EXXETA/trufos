import {
  createProgram,
  forEachChild,
  type InterfaceDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  type Node,
  type SourceFile,
  SyntaxKind,
  type TypeAliasDeclaration,
  TypeFormatFlags,
} from 'typescript';

type TypeDeclaration = InterfaceDeclaration | TypeAliasDeclaration;

/**
 * Generates the type declarations of the script editor from `GlobalScriptingApi`: a global for each
 * of its members, plus the interfaces and type aliases of the same file that it references by name,
 * directly or through each other.
 * @param shimPath the path of `src/shim/scripting.ts`
 * @returns the content of the declaration file
 */
export function generateScriptingApiDeclarations(shimPath: string): string {
  const program = createProgram([shimPath], { strict: true });
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(shimPath);
  if (!sourceFile) throw new Error(`${shimPath} not found`);

  const declarations = new Map<string, TypeDeclaration>();
  forEachChild(sourceFile, (node) => {
    if (isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)) {
      declarations.set(node.name.text, node);
    }
  });
  const api = declarations.get('GlobalScriptingApi');
  if (api == null || !isInterfaceDeclaration(api)) {
    throw new Error('GlobalScriptingApi not found');
  }

  const globals = checker.getPropertiesOfType(checker.getTypeAtLocation(api)).map((symbol) => {
    const type = checker.getTypeOfSymbolAtLocation(symbol, api);
    return `declare const ${symbol.name}: ${checker.typeToString(type, undefined, TypeFormatFlags.NoTruncation)};`;
  });
  if (globals.length === 0) throw new Error('Could not resolve types in GlobalScriptingApi');

  const types = [...findReferencedTypes(api, declarations)].map((declaration) =>
    printWithoutExport(declaration, sourceFile)
  );
  return `// Auto-generated from src/shim/scripting.ts – do not edit manually\n${[...types, ...globals].join('\n\n')}\n`;
}

/** @returns the declarations the given node references by name, directly or through each other */
function findReferencedTypes(
  node: Node,
  declarations: Map<string, TypeDeclaration>
): Set<TypeDeclaration> {
  const referenced = new Set<TypeDeclaration>();
  const visit = (child: Node) => {
    if (isTypeReferenceNode(child) && isIdentifier(child.typeName)) {
      const declaration = declarations.get(child.typeName.text);
      if (declaration != null && !referenced.has(declaration)) {
        referenced.add(declaration);
        visit(declaration);
      }
    }
    forEachChild(child, visit);
  };
  forEachChild(node, visit);
  return referenced;
}

/**
 * Prints a declaration with its doc comment, without `export`, so it is a global type of the
 * script editor.
 */
function printWithoutExport(declaration: TypeDeclaration, sourceFile: SourceFile): string {
  const text = declaration.getFullText(sourceFile);
  const exportKeyword = declaration.modifiers?.find(
    ({ kind }) => kind === SyntaxKind.ExportKeyword
  );
  if (exportKeyword == null) return text.trim();
  const start = declaration.getFullStart();
  const before = text.slice(0, exportKeyword.getStart(sourceFile) - start);
  const after = text.slice(exportKeyword.getEnd() - start).trimStart();
  return `${before}${after}`.trim();
}
