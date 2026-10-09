import {
  zcodeRepoOverviewTool,
  zcodeAnalyzeModuleTool,
  zcodeSearchCodeTool,
  zcodeReadFileTool,
  zcodeListFilesTool,
} from '../src/mastra/tools/zcode-tools.js';

async function test() {
  console.log('=== 1. Testing Overview ===');
  const overview = await zcodeRepoOverviewTool.execute({ section: 'all' });
  console.log('Overview success:', (overview as any).success, 'Tech stack:', (overview as any).techStack?.runtime);

  console.log('\n=== 2. Testing Analyze Module (desktop) ===');
  const desktopAnalysis = await zcodeAnalyzeModuleTool.execute({ moduleName: 'desktop' });
  console.log('Desktop package:', (desktopAnalysis as any).packageName, 'Workspace deps:', (desktopAnalysis as any).workspaceDependencies);

  console.log('\n=== 3. Testing Search (text-ui-base) ===');
  const searchRes = await zcodeSearchCodeTool.execute({ query: 'text-ui-base', maxResults: 3 });
  console.log('Search matches count:', (searchRes as any).totalMatches, 'First match file:', (searchRes as any).results?.[0]?.file);

  console.log('\n=== 4. Testing Read File (DESIGN.md) ===');
  const readRes = await zcodeReadFileTool.execute({ filePath: 'DESIGN.md', startLine: 1, endLine: 10 });
  console.log('Read lines:', (readRes as any).startLine, 'to', (readRes as any).endLine, 'Total lines in file:', (readRes as any).totalLines);

  console.log('\n=== 5. Testing List Files (packages) ===');
  const listRes = await zcodeListFilesTool.execute({ subPath: 'packages', maxDepth: 1, includeFiles: false });
  console.log('Packages subdirs count:', (listRes as any).tree?.length, 'Names:', (listRes as any).tree?.map((n: any) => n.name).join(', '));
}

test().catch(console.error);
