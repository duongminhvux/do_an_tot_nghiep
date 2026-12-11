"""Prepare the source-audited 2026-12-11 holdout from two local public PDFs.

No inference is used to author checkpoints. Images, references and hashes remain
local. These are selected checks, NOT fully annotated training transcripts.
"""
import argparse
import copy
import hashlib
import json
from pathlib import Path

import pymupdf
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SOURCES = {
    'hau2018': ('hau-sample-2018-fast.pdf', 'https://siteresources.blob.core.windows.net/siteresourcescontainer/hauportal/media/root/exams/support/individuals/toeic_sample-test-2018_v70_orfeas.pdf'),
    'hk': ('toeic-hk-handbook.pdf', 'https://www.toeic.com.hk/pdf/TOEIC_LR_examinee_handbook.pdf'),
}


def definitions():
    rows = []
    def add(name, page, clip, kind, texts, tags, **extra):
        rows.append(dict(name='holdout_'+name, page=page, clip=clip, type=kind,
                         texts=texts, tags=tags, source_id='hau2018', **extra))
    add('job',17,[35,225,562,490],'ADVERTISEMENT',
        ['Communications Expert Needed','Green World','Director of Communications','jobs@greenworld.org','June 30'],['part6','advertisement'],
        blanks=[131,132,133,134],blank_contexts=[{'number':131,'before':'The position','after':'writing speeches'},{'number':133,'before':'To','after':', please e-mail'}])
    add('order',18,[35,98,560,517],'EMAIL',
        ['ed_franklin@topautos.com','service@specialtyparts.com','7493256','48896974','$5,291','30 days','Susan Fowler'],['part6','email','numeric'],
        blanks=[135,136,137,138],blank_contexts=[{'number':135,'before':'We would like','after':'you that your order'},{'number':137,'before':'Our invoice in the amount of $5,291 is','after':'to this e-mail'}])
    add('park',19,[35,112,562,296],'NOTICE',
        ['Welcome to Red Cedar Park','250,000','leaving pets at home','Camping is allowed only in designated areas.'],['part6','notice'],blanks=[139,140,141,142])
    add('homes',20,[35,114,562,318],'ARTICLE',
        ['Sales of New Homes Down','November','Housing Department','1.5 million','7 percent'],['part6','article','numeric'],blanks=[143,144,145,146])
    add('recipe',21,[35,211,565,495],'OTHER',
        ['Vegetable Pasta','500 grams pasta','2 onions, chopped','3 cloves garlic, crushed','4 broccoli florets, chopped','about 10 minutes','Top with the basil, and serve.'],['recipe','lists'],
        reading_order=['Ingredients','500 grams pasta','Salt and pepper to taste','Directions','Top with the basil'])
    add('concert',22,[98,100,480,405],'NOTICE',
        ['Donny Ray Williams','Memphis, TN (three nights)','Nashville, TN (two nights)','Southern Records','Florida in July'],['notice'],allowed_types=['NOTICE','ARTICLE'])
    add('library',23,[108,96,492,399],'ARTICLE',
        ['Downtown Public Library','September 10th','Stavroula Catsouli','Thessaloniki, Greece','Jacopo Peri','$50'],['newsletter','article','numeric'])
    add('chat',24,[157,120,430,453],'MESSAGE',
        ['Alicia L','Gene H','11:47 A.M.','11:49 A.M.','11:51 A.M.','11:52 A.M.','How about 3:00?'],['chat','reading_order'],
        reading_order=['11:47 A.M.','11:49 A.M.','11:51 A.M.','11:52 A.M.'])
    add('boss',25,[108,95,492,480],'ARTICLE',
        ['Most Workers Would Rather Not Be The Boss','ProSource','1,000','70%','25%','65%','30%'],['article','insertions','numeric'],insertions=[1,2,3,4])
    add('weather',26,[40,100,565,400],'OTHER',
        ['Local Weather Forecast','High near -2C','Low near -9C','8 to 10 kph','High 3. Low -5.','Showers. Highs about 6 and lows near -2.'],['forecast','numeric','field_association'],
        allowed_types=['OTHER','SCHEDULE'],field_pairs=[['Today','High near -2C'],['Tonight','Low near -9C'],['Saturday','Showers']])
    add('watch',27,[100,100,495,405],'ARTICLE',
        ['Swiss Watchmakers On Time','ZURICH (January 10)','500','53 percent','41 percent','2.5 minutes','32 percent','3.7 watches'],['article','two_columns','reading_order','numeric'],
        reading_order=['ZURICH (January 10)','The study, by a famous watchmaker','The watchmaker asked 500','found that 53 percent','Women were more likely','an average of 3.7 watches'])
    add('groupchat',28,[65,122,535,575],'MESSAGE',
        ['Elena E.','Yoshi M.','Raul R.','Sylvia P.','2:35 P.M.','2:37 P.M.','2:44 P.M.','2:55 P.M.','3:03 P.M.'],['chat','reading_order'],
        reading_order=['2:35 P.M.','2:37 P.M.','2:38 P.M.','2:39 P.M.','2:40 P.M.','2:42 P.M.','2:44 P.M.','2:55 P.M.','2:58 P.M.','2:59 P.M.','3:01 P.M.','3:03 P.M.'])
    add('inventory',30,[35,95,565,525],'EMAIL',
        ['y_perez@toptech.com','l_voss@toptech.com','Inventory','fewer than 5','Thursday morning'],['email','table','insertions'],insertions=[1,2,3,4],
        table_data_rows=[['4350','Terex Copier Paper (500 sheets)','$8.95','2'],['6214','CopyTrue Printer Ink (black)','$29.95','1'],['6215','CopyTrue Printer Ink (color)','$31.95','4'],['7927','ClearBrite Monitor Cleaners (100 wipes)','$24.95','3']])
    add('hotel',31,[56,100,540,503],'NOTICE',
        ['Welcome to the SeaView Hotel!','722 Pacific Beach Dr','info@seaviewhotel.com','(858) 548-4607','6-10 A.M.','No children under 16','ALL CHILDREN UNDER 12'],['notice','lists','numeric'],list_type='bulletList')
    add('sidewalk_notice',32,[56,90,536,315],'NOTICE',
        ['City of Brock Ridge','removing snow','(303) 347-1924','services@brockridge.gov','The Brock Ridge Sidewalk Maintenance and Repair Program.'],['notice'])
    add('sidewalk_email',32,[56,333,536,747],'EMAIL',
        ['lkauffman@suremail.com','services@brockridge.gov','April 27','Sidewalk Assistance Program','15 Washington Street','a car and a delivery truck','Linda Kauffman'],['email'])
    add('callnote',34,[52,95,545,376],'FORM',
        ['WHILE YOU WERE OUT','Caleb Crawford','Sandra Carter','Carter Consulting','(212)-294-4607','scarter@carterconsulting.com','Thursday morning meeting','Friday if possible'],['form','checkboxes','handwriting'],
        field_pairs=[['For','Caleb Crawford'],['Name','Sandra Carter'],['Phone','(212)-294-4607']])
    add('meeting_email',34,[56,380,536,752],'EMAIL',
        ['c_crawford@crawford_architects.com','scarter@carterconsulting.com','Friday at 10','room 501','5th floor','Yasmine Bukhari','Forsyth project'],['email','numeric'])
    add('receipt',36,[64,84,530,434],'RECEIPT',
        ['Mr. Trevor McGee','24 Smith Street','(540) 238-7798','$227.43','1783','8.3%','$17.43'],['receipt','table','numeric'],allowed_types=['RECEIPT','INVOICE'],
        table_data_rows=[['307','June 20','June 23','3','$70.00','$210.00']])
    add('survey_email',36,[37,447,559,756],'EMAIL',
        ['customer_service@travelersparadise.net','trevor_mgee@housemail.com','July 14','Dear Trevor McGee','Penelope Schneider, President'],['email'])
    add('survey',37,[30,59,568,469],'FORM',
        ['GUEST SATISFACTION SURVEY','Trevor McGee','3 nights','allergic to wheat','gluten-free','disappointed'],['form','table','checkboxes'],
        table_data_rows=[['Overall Experience as a Guest','','','X','',''],['Overall Quality of Room','','','','X',''],['Helpfulness of Staff','','','','X',''],['Quality of Service','','','','X',''],['Quality of Restaurant','X','','','',''],['Value Received for the Price','','','','','X']])
    add('course',38,[35,100,565,303],'NOTICE',
        ['COURSE DESCRIPTION','English 102','Gordon Lewis','September 3rd','room 207','M-W-F 10:00 -10:50','Romeo and Juliet','John Keats'],['notice','numeric'],allowed_types=['NOTICE','OTHER'])
    add('housing_email',38,[37,317,555,738],'EMAIL',
        ['lsweeny@njrealestate.com','glewis@maplemail.net','Searching for housing in Newark','September 1st','Lincoln High School','$3,000','Claremont Inn'],['email','numeric'])
    add('housing_reply',39,[37,69,559,438],'EMAIL',
        ['lsweeny@njrealestate.com','glewis@maplemail.net','Forest Hill','15 minutes by car','30 minutes by bus','Best,','Larry'],['email','numeric'])
    add('train',40,[90,100,539,260],'SCHEDULE',
        ['TRAIN SCHEDULE','Washington DC','Philadelphia'],['schedule','table','numeric'],
        table_data_rows=[['Washington DC','Atlanta','$125','8:00, 13:00, 17:00'],['Washington DC','Chicago','$101','6:00, 10:00, 14:00, 18:00'],['Washington DC','Harrisburg','$78','9:00, 18:00'],['Washington DC','New York','$79','hourly, from 6:00 to 20:00'],['Washington DC','Philadelphia','$49','hourly, from 6:00 to 20:00']])
    add('jenna',40,[129,299,489,408],'MESSAGE',
        ['Jenna','Hi Panos.','Monday at 1:30','See you Monday at 11:30!','4:25 P.M.'],['chat','numeric'])
    add('panos',40,[129,444,489,579],'MESSAGE',
        ['Panos','Hi Jenna.','1:30 or 11:30?','1.5 hours','4:39 P.M.'],['chat','numeric'])
    add('hk_sale',15,[325,229,562,450],'ADVERTISEMENT',
        ['ATTENTION ART ENTHUSIASTS','Becksvoort Gallery','299 Norman Street, Melbourne','Friday, July 15','8:30 A.M.','4:00 P.M.','http://www.becksvoort.com/market.'],['advertisement','numeric'],allowed_types=['ADVERTISEMENT','NOTICE'])
    add('hk_letter',16,[35,127,290,450],'LETTER',
        ['January 15','Jeanne Sokol','14 Jubilee Street','Dear Ms. Sokol:','January 7','over thirty minutes','Simon Jenkins','Guest Relations'],['letter'])
    add('hk_voucher',16,[35,461,290,614],'TICKET',
        ['Winchester Falls','The finest dining in Britain!','\u00a325','London, Birmingham, Manchester','December 31','0616 555-4239','77 Twickenham Road'],['voucher','numeric'],allowed_types=['TICKET','ADVERTISEMENT','OTHER'])
    for row in rows:
        if row['name'].startswith('holdout_hk_'): row['source_id']='hk'
    return rows


def prepare(folder):
    if (folder/'cases.json').exists() or (folder/'seal.json').exists():
        raise ValueError('Dataset already exists; do not overwrite annotations')
    (folder/'images').mkdir(parents=True,exist_ok=True)
    (folder/'references').mkdir(exist_ok=True)
    hashes={key:hashlib.sha256((folder/'sources'/data[0]).read_bytes()).hexdigest() for key,data in SOURCES.items()}
    docs={key:pymupdf.open(folder/'sources'/data[0]) for key,data in SOURCES.items()}
    rows=definitions()
    for row in rows:
        key=row['source_id']; page=docs[key][row['page']-1]
        path=folder/'images'/f"{row['name']}.png"
        page.get_pixmap(matrix=pymupdf.Matrix(2.7,2.7),clip=pymupdf.Rect(row['clip']),alpha=False).save(path)
        # Native text is source evidence, not verified JSON and never training gold.
        native=page.get_text(clip=pymupdf.Rect(row['clip']))
        (folder/'references'/f"{row['name']}.native.txt").write_text(native,encoding='utf8')
        row.update(path=path.relative_to(folder).as_posix(),source_path='sources/'+SOURCES[key][0],
            source_sha256=hashes[key],source_url=SOURCES[key][1],split='test',
            image_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
            origin='Independent source PDF; selected source-audited checkpoints authored before inference',
            annotation_status='source_audited_checkpoints',
            evaluation_scope='Selected text, numbers and declared structure; not full transcription or pixel fidelity.',
            label=row['name'].removeprefix('holdout_').replace('_',' '),
            independent_document_id=row['name'],variant='original')
    # Simulated degraded scans stay in the SAME test source group as the originals.
    for name in ['order','watch','inventory','receipt','chat']:
        row=copy.deepcopy(next(r for r in rows if r['name']=='holdout_'+name))
        original=folder/row['path']; row['name']+='_degraded'
        target=folder/'images'/f"{row['name']}.jpg"
        im=Image.open(original).convert('L')
        im=im.resize((int(im.width*.55),int(im.height*.55)),Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(.45))
        im.save(target,quality=45)
        row.update(path=target.relative_to(folder).as_posix(),image_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                   variant='simulated_scan_55pct_blur045_jpeg45',label=row['label']+' / degraded')
        row['tags'].append('simulated_scan');rows.append(row)
    # Two real paired-document regions also test document boundary/order detection.
    for name,page_num,rect,parts,kinds in [
        ('sidewalk_pair',32,[56,90,536,747],['sidewalk_notice','sidewalk_email'],['NOTICE','EMAIL']),
        ('hotel_pair',36,[37,84,559,756],['receipt','survey_email'],[['RECEIPT','INVOICE'],['EMAIL']]),
    ]:
        parts=[next(r for r in rows if r['name']=='holdout_'+part) for part in parts]
        row=copy.deepcopy(parts[0]);row['name']='holdout_'+name
        target=folder/'images'/f"{row['name']}.png"
        docs['hau2018'][page_num-1].get_pixmap(matrix=pymupdf.Matrix(2.7,2.7),clip=pymupdf.Rect(rect),alpha=False).save(target)
        for key in ['type','allowed_types','table_data_rows']:row.pop(key,None)
        row.update(path=target.relative_to(folder).as_posix(),image_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                   clip=rect,texts=[t for part in parts for t in part['texts']],tags=['multiple_documents','reading_order'],
                   independent_document_id=[p['independent_document_id'] for p in parts],variant='paired_region',label=name.replace('_',' '),
                   allowed_document_types=[[k] if isinstance(k,str) else k for k in kinds])
        rows.append(row)
    (folder/'cases.json').write_text(json.dumps(rows,indent=2,ensure_ascii=False),encoding='utf8')
    old=['8f59abfa8f5ef653624cfc7a9810caff2d1d366012179363e4a978caa9d16d4c','b0567204bd24d749de8593ca60fae84d5ad880d0b4a5d956e5bf97ab15cf9d1a']
    (folder/'excluded-sources.json').write_text(json.dumps(old,indent=2),encoding='utf8')
    (folder/'provenance.json').write_text(json.dumps({key:{'url':value[1],'sha256':hashes[key],'downloaded':'2026-12-11'} for key,value in SOURCES.items()},indent=2),encoding='utf8')
    print(json.dumps({'images':len(rows),'distinct_documents':30,'sources':len(docs),'split':'test only'}))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder',type=Path)
    prepare(parser.parse_args().folder.resolve())
